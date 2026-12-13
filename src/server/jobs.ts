import type { DbInstance } from './db.js';
import { query, queryOne } from './db.js';
import { realtimeHub } from './ws.js';

export type JobType = 'ANALYTICS_EXPORT' | 'MATCH_DIGEST';

export interface BackgroundJobRecord {
  id: number;
  job_type: JobType;
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  triggered_by: number;
  result_summary: string;
  payload_json: string;
  created_at: string;
  completed_at: string | null;
}

export async function enqueueAndRunJob(
  db: DbInstance,
  jobType: JobType,
  triggeredByUserId: number,
  immediate = false,
): Promise<BackgroundJobRecord> {
  const inserted = await queryOne<{ id: number }>(
    db,
    `INSERT INTO background_jobs (job_type, status, triggered_by, result_summary, payload_json)
     VALUES ($1, 'QUEUED', $2, 'Queued for asynchronous worker execution', '{}')
     RETURNING id`,
    [jobType, triggeredByUserId],
  );
  if (!inserted) throw new Error('Failed to enqueue job');
  const jobId = inserted.id;

  const execute = async () => {
    try {
      await db.query(`UPDATE background_jobs SET status = 'RUNNING' WHERE id = $1`, [jobId]);

      if (jobType === 'ANALYTICS_EXPORT') {
        const userCounts = await query<{ role: string; count: string }>(
          db,
          `SELECT role, COUNT(*)::text AS count FROM users GROUP BY role`,
        );
        const exchangeCounts = await query<{ status: string; count: string }>(
          db,
          `SELECT status, COUNT(*)::text AS count FROM exchange_requests GROUP BY status`,
        );
        const totalReviews = await queryOne<{ count: string; avgrating: string | null }>(
          db,
          `SELECT COUNT(*)::text AS count, AVG(rating)::text AS avgrating FROM reviews`,
        );

        const payload = {
          generatedAt: new Date().toISOString(),
          usersByRole: Object.fromEntries(userCounts.map((r) => [r.role, Number(r.count)])),
          exchangesByStatus: Object.fromEntries(exchangeCounts.map((r) => [r.status, Number(r.count)])),
          reviewsCount: Number(totalReviews?.count ?? 0),
          averageRating: totalReviews?.avgrating ? Number(Number(totalReviews.avgrating).toFixed(2)) : 0,
        };

        const totalExchanges = exchangeCounts.reduce((acc, row) => acc + Number(row.count), 0);
        const completed = Number(exchangeCounts.find((e) => e.status === 'COMPLETED')?.count ?? 0);
        const summary = `Analytics report ready: ${totalExchanges} exchanges (${completed} completed), ${payload.reviewsCount} verified reviews.`;

        await db.query(
          `UPDATE background_jobs
           SET status = 'COMPLETED', result_summary = $1, payload_json = $2, completed_at = NOW()
           WHERE id = $3`,
          [summary, JSON.stringify(payload), jobId],
        );
      } else {
        // MATCH_DIGEST
        const students = await query<{ id: number; name: string }>(
          db,
          `SELECT id, name FROM users WHERE role = 'STUDENT' AND status = 'ACTIVE'`,
        );

        let notificationsSent = 0;

        for (const student of students) {
          const row = await queryOne<{ cnt: string }>(
            db,
            `SELECT COUNT(DISTINCT peer.id)::text AS cnt
             FROM user_skills my_want
             JOIN user_skills peer_offer
               ON peer_offer.skill_id = my_want.skill_id AND peer_offer.type = 'OFFER'
             JOIN user_skills my_offer
               ON my_offer.user_id = my_want.user_id AND my_offer.type = 'OFFER'
             JOIN user_skills peer_want
               ON peer_want.user_id = peer_offer.user_id
              AND peer_want.skill_id = my_offer.skill_id
              AND peer_want.type = 'WANT'
             JOIN users peer ON peer.id = peer_offer.user_id
             WHERE my_want.user_id = $1 AND my_want.type = 'WANT'
               AND peer.id != $1 AND peer.status = 'ACTIVE'`,
            [student.id],
          );

          const reciprocalCount = Number(row?.cnt ?? 0);
          if (reciprocalCount > 0) {
            await db.query(
              `INSERT INTO notifications (user_id, title, body, type)
               VALUES ($1, $2, $3, 'MATCH')`,
              [
                student.id,
                'Weekly Skill Match Digest',
                `You have ${reciprocalCount} active reciprocal peer match${reciprocalCount > 1 ? 'es' : ''} available this week.`,
              ],
            );
            notificationsSent++;
            realtimeHub.sendToUser(student.id, {
              type: 'notification:new',
              title: 'Weekly Skill Match Digest',
            });
          }
        }

        const payload = {
          processedStudents: students.length,
          notificationsDispatched: notificationsSent,
          generatedAt: new Date().toISOString(),
        };
        const summary = `Dispatched ${notificationsSent} reciprocal match digest notification(s) across ${students.length} active students.`;

        await db.query(
          `UPDATE background_jobs
           SET status = 'COMPLETED', result_summary = $1, payload_json = $2, completed_at = NOW()
           WHERE id = $3`,
          [summary, JSON.stringify(payload), jobId],
        );
      }

      realtimeHub.sendToUser(triggeredByUserId, {
        type: 'job:completed',
        jobId,
        jobType,
      });
    } catch (err) {
      await db.query(
        `UPDATE background_jobs
         SET status = 'FAILED', result_summary = $1, completed_at = NOW()
         WHERE id = $2`,
        [err instanceof Error ? err.message : 'Job failed', jobId],
      );
    }
  };

  if (immediate) {
    await execute();
  } else {
    setTimeout(() => {
      void execute();
    }, 50);
  }

  const job = await queryOne<BackgroundJobRecord>(
    db,
    'SELECT * FROM background_jobs WHERE id = $1',
    [jobId],
  );
  return job!;
}
