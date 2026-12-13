/**
 * In-memory PostgreSQL-compatible query engine used as a fallback when no
 * PostgreSQL server is reachable (e.g., AI Studio container previews without
 * Cloud SQL provisioned). Mirrors the 13-table schema and every SQL query
 * executed by the ReSkill backend.
 */

export interface QueryResult {
  rows: any[];
  rowCount: number | null;
}

interface TableStore {
  users: any[];
  refresh_tokens: any[];
  skill_categories: any[];
  skills: any[];
  user_skills: any[];
  exchange_requests: any[];
  sessions: any[];
  messages: any[];
  reviews: any[];
  moderation_reports: any[];
  portfolio_uploads: any[];
  background_jobs: any[];
  notifications: any[];
}

type TableName = keyof TableStore;

function nowIso(): string {
  return new Date().toISOString();
}

function formatScheduledAt(val: unknown): string {
  const d = new Date(String(val));
  if (Number.isNaN(d.getTime())) return String(val ?? '');
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function parseSqlValuesTuples(valuesPart: string, params: unknown[]): unknown[][] {
  const tuples: unknown[][] = [];
  let i = 0;
  const len = valuesPart.length;

  const skipWs = () => {
    while (i < len && /\s/.test(valuesPart[i])) i++;
  };

  while (i < len) {
    skipWs();
    if (valuesPart[i] === ',') {
      i++;
      continue;
    }
    if (valuesPart[i] !== '(') break;
    i++; // consume '('

    const row: unknown[] = [];
    while (i < len) {
      skipWs();
      if (valuesPart[i] === ')') {
        i++;
        break;
      }
      if (valuesPart[i] === ',') {
        i++;
        continue;
      }

      if (valuesPart[i] === "'") {
        // single-quoted SQL string with '' escaping
        i++;
        let str = '';
        while (i < len) {
          if (valuesPart[i] === "'" && valuesPart[i + 1] === "'") {
            str += "'";
            i += 2;
          } else if (valuesPart[i] === "'") {
            i++;
            break;
          } else {
            str += valuesPart[i++];
          }
        }
        row.push(str);
      } else {
        // token until ',' or ')'
        let tok = '';
        while (i < len && valuesPart[i] !== ',' && valuesPart[i] !== ')') {
          tok += valuesPart[i++];
        }
        const trimmed = tok.trim();
        if (trimmed.startsWith('$')) {
          const idx = Number(trimmed.slice(1)) - 1;
          row.push(params[idx]);
        } else if (/^true$/i.test(trimmed)) {
          row.push(true);
        } else if (/^false$/i.test(trimmed)) {
          row.push(false);
        } else if (/^null$/i.test(trimmed)) {
          row.push(null);
        } else if (/^now\(\)$/i.test(trimmed)) {
          row.push(nowIso());
        } else if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
          row.push(Number(trimmed));
        } else {
          row.push(trimmed);
        }
      }
    }
    tuples.push(row);
  }

  return tuples;
}

export class MockPgPool {
  private tables: TableStore = {
    users: [],
    refresh_tokens: [],
    skill_categories: [],
    skills: [],
    user_skills: [],
    exchange_requests: [],
    sessions: [],
    messages: [],
    reviews: [],
    moderation_reports: [],
    portfolio_uploads: [],
    background_jobs: [],
    notifications: [],
  };

  private seq: Record<TableName, number> = {
    users: 0,
    refresh_tokens: 0,
    skill_categories: 0,
    skills: 0,
    user_skills: 0,
    exchange_requests: 0,
    sessions: 0,
    messages: 0,
    reviews: 0,
    moderation_reports: 0,
    portfolio_uploads: 0,
    background_jobs: 0,
    notifications: 0,
  };

  private nextId(table: TableName): number {
    this.seq[table] += 1;
    return this.seq[table];
  }

  async end(): Promise<void> {
    // No-op for in-memory store
  }

  async query(text: string, params: unknown[] = []): Promise<QueryResult> {
    const sql = text.replace(/\s+/g, ' ').trim();

    // ── Health / DDL / Truncate ─────────────────────────────────────────────
    if (/^SELECT 1 AS ok$/i.test(sql)) {
      return { rows: [{ ok: 1 }], rowCount: 1 };
    }

    if (/^(CREATE|ALTER)\s+/i.test(sql)) {
      return { rows: [], rowCount: 0 };
    }

    if (/^TRUNCATE\s+/i.test(sql)) {
      for (const key of Object.keys(this.tables) as TableName[]) {
        this.tables[key] = [];
        this.seq[key] = 0;
      }
      return { rows: [], rowCount: 0 };
    }

    // ── INSERTS ─────────────────────────────────────────────────────────────
    if (/^INSERT INTO /i.test(sql)) {
      return this.handleInsert(sql, params);
    }

    // ── UPDATES ─────────────────────────────────────────────────────────────
    if (/^UPDATE /i.test(sql)) {
      return this.handleUpdate(sql, params);
    }

    // ── DELETES ─────────────────────────────────────────────────────────────
    if (/^DELETE FROM /i.test(sql)) {
      return this.handleDelete(sql, params);
    }

    // ── SELECTS ─────────────────────────────────────────────────────────────
    if (/^SELECT /i.test(sql)) {
      return this.handleSelect(sql, params);
    }

    return { rows: [], rowCount: 0 };
  }

  private handleInsert(sql: string, params: unknown[]): QueryResult {
    const match = sql.match(/^INSERT INTO (\w+)\s*\(([^)]+)\)\s*VALUES\s*([\s\S]*?)(?:\s+ON CONFLICT[\s\S]*?)?(?:\s+RETURNING\s+([\s\S]+))?$/i);
    if (!match) {
      return { rows: [], rowCount: 0 };
    }
    const table = match[1] as TableName;
    const cols = match[2].split(',').map((c) => c.trim());
    let valuesPart = match[3].trim();
    // Strip trailing ON CONFLICT / RETURNING if regex matched greedily
    valuesPart = valuesPart.replace(/\s+ON CONFLICT[\s\S]*$/i, '').replace(/\s+RETURNING[\s\S]*$/i, '').trim();

    const tuples = parseSqlValuesTuples(valuesPart, params);
    const hasOnConflictUserSkill = /ON CONFLICT\s*\(user_id,\s*skill_id,\s*type\)/i.test(sql);
    const insertedRows: any[] = [];

    for (const tuple of tuples) {
      const record: Record<string, any> = {};
      cols.forEach((col, idx) => {
        record[col] = tuple[idx];
      });

      if (table === 'users') {
        if (this.tables.users.some((u) => u.email === record.email)) {
          const err: any = new Error('duplicate key value violates unique constraint');
          err.code = '23505';
          throw err;
        }
        const row = {
          id: this.nextId('users'),
          name: record.name ?? '',
          email: record.email ?? '',
          password_hash: record.password_hash ?? '',
          role: record.role ?? 'STUDENT',
          university: record.university ?? '',
          major: record.major ?? '',
          bio: record.bio ?? '',
          avatar_url: record.avatar_url ?? '',
          status: record.status ?? 'ACTIVE',
          created_at: record.created_at ?? nowIso(),
        };
        this.tables.users.push(row);
        insertedRows.push(row);
      } else if (table === 'refresh_tokens') {
        const row = {
          id: this.nextId('refresh_tokens'),
          user_id: Number(record.user_id),
          token_hash: record.token_hash,
          expires_at: record.expires_at,
          revoked: Boolean(record.revoked ?? false),
          created_at: nowIso(),
        };
        this.tables.refresh_tokens.push(row);
        insertedRows.push(row);
      } else if (table === 'skill_categories') {
        const row = {
          id: this.nextId('skill_categories'),
          name: record.name,
          slug: record.slug,
          description: record.description ?? '',
        };
        this.tables.skill_categories.push(row);
        insertedRows.push(row);
      } else if (table === 'skills') {
        if (this.tables.skills.some((s) => s.name === record.name)) {
          const err: any = new Error('duplicate key value violates unique constraint');
          err.code = '23505';
          throw err;
        }
        const row = {
          id: this.nextId('skills'),
          category_id: Number(record.category_id),
          name: record.name,
          description: record.description ?? '',
        };
        this.tables.skills.push(row);
        insertedRows.push(row);
      } else if (table === 'user_skills') {
        const existing = this.tables.user_skills.find(
          (us) =>
            us.user_id === Number(record.user_id) &&
            us.skill_id === Number(record.skill_id) &&
            us.type === record.type,
        );
        if (existing && hasOnConflictUserSkill) {
          existing.proficiency = record.proficiency ?? existing.proficiency;
          existing.notes = record.notes ?? existing.notes;
          insertedRows.push(existing);
        } else if (existing) {
          const err: any = new Error('duplicate key value violates unique constraint');
          err.code = '23505';
          throw err;
        } else {
          const row = {
            id: this.nextId('user_skills'),
            user_id: Number(record.user_id),
            skill_id: Number(record.skill_id),
            type: record.type,
            proficiency: record.proficiency ?? 'INTERMEDIATE',
            notes: record.notes ?? '',
            verified: Boolean(record.verified ?? false),
            created_at: record.created_at ?? nowIso(),
          };
          this.tables.user_skills.push(row);
          insertedRows.push(row);
        }
      } else if (table === 'exchange_requests') {
        const row = {
          id: this.nextId('exchange_requests'),
          requester_id: Number(record.requester_id),
          recipient_id: Number(record.recipient_id),
          offered_skill_id: Number(record.offered_skill_id),
          requested_skill_id: Number(record.requested_skill_id),
          status: record.status ?? 'PENDING',
          proposed_schedule: record.proposed_schedule ?? '',
          message: record.message ?? '',
          created_at: record.created_at ?? nowIso(),
          updated_at: record.updated_at ?? nowIso(),
        };
        this.tables.exchange_requests.push(row);
        insertedRows.push(row);
      } else if (table === 'sessions') {
        const row = {
          id: this.nextId('sessions'),
          exchange_id: Number(record.exchange_id),
          scheduled_at: record.scheduled_at,
          duration_minutes: Number(record.duration_minutes ?? 60),
          meeting_notes: record.meeting_notes ?? '',
          status: record.status ?? 'SCHEDULED',
          created_at: nowIso(),
        };
        this.tables.sessions.push(row);
        insertedRows.push(row);
      } else if (table === 'messages') {
        const row = {
          id: this.nextId('messages'),
          exchange_id: Number(record.exchange_id),
          sender_id: Number(record.sender_id),
          body: record.body,
          created_at: record.created_at ?? nowIso(),
        };
        this.tables.messages.push(row);
        insertedRows.push(row);
      } else if (table === 'reviews') {
        const dup = this.tables.reviews.some(
          (r) => r.exchange_id === Number(record.exchange_id) && r.reviewer_id === Number(record.reviewer_id),
        );
        if (dup) {
          const err: any = new Error('duplicate key value violates unique constraint');
          err.code = '23505';
          throw err;
        }
        const row = {
          id: this.nextId('reviews'),
          exchange_id: Number(record.exchange_id),
          reviewer_id: Number(record.reviewer_id),
          reviewee_id: Number(record.reviewee_id),
          rating: Number(record.rating),
          comment: record.comment ?? '',
          created_at: record.created_at ?? nowIso(),
        };
        this.tables.reviews.push(row);
        insertedRows.push(row);
      } else if (table === 'moderation_reports') {
        const row = {
          id: this.nextId('moderation_reports'),
          reporter_id: Number(record.reporter_id),
          reported_user_id: Number(record.reported_user_id),
          exchange_id: record.exchange_id != null ? Number(record.exchange_id) : null,
          reason: record.reason,
          details: record.details ?? '',
          status: record.status ?? 'OPEN',
          moderator_id: record.moderator_id != null ? Number(record.moderator_id) : null,
          resolution_notes: record.resolution_notes ?? '',
          created_at: record.created_at ?? nowIso(),
          resolved_at: record.resolved_at ?? null,
        };
        this.tables.moderation_reports.push(row);
        insertedRows.push(row);
      } else if (table === 'portfolio_uploads') {
        const row = {
          id: this.nextId('portfolio_uploads'),
          user_id: Number(record.user_id),
          skill_id: Number(record.skill_id),
          original_name: record.original_name,
          stored_name: record.stored_name,
          mime_type: record.mime_type,
          size_bytes: Number(record.size_bytes),
          file_data: record.file_data ?? null,
          created_at: nowIso(),
        };
        this.tables.portfolio_uploads.push(row);
        insertedRows.push(row);
      } else if (table === 'background_jobs') {
        const row = {
          id: this.nextId('background_jobs'),
          job_type: record.job_type,
          status: record.status ?? 'QUEUED',
          triggered_by: Number(record.triggered_by),
          result_summary: record.result_summary ?? '',
          payload_json: record.payload_json ?? '{}',
          created_at: record.created_at ?? nowIso(),
          completed_at: record.completed_at ?? null,
        };
        this.tables.background_jobs.push(row);
        insertedRows.push(row);
      } else if (table === 'notifications') {
        const row = {
          id: this.nextId('notifications'),
          user_id: Number(record.user_id),
          title: record.title,
          body: record.body,
          type: record.type ?? 'INFO',
          is_read: Boolean(record.is_read ?? false),
          created_at: record.created_at ?? nowIso(),
        };
        this.tables.notifications.push(row);
        insertedRows.push(row);
      }
    }

    const mapped = insertedRows.map((r) => this.projectReturning(table, r));
    return { rows: mapped, rowCount: mapped.length };
  }

  private projectReturning(table: TableName, r: any): any {
    if (table === 'skills') {
      return { ...r, categoryId: r.category_id };
    }
    if (table === 'user_skills') {
      return { ...r, skillId: r.skill_id };
    }
    if (table === 'exchange_requests') {
      return { ...r, createdAt: r.created_at, updatedAt: r.updated_at };
    }
    if (table === 'sessions') {
      return {
        ...r,
        exchangeId: r.exchange_id,
        scheduledAt: r.scheduled_at,
        durationMinutes: r.duration_minutes,
        meetingNotes: r.meeting_notes,
      };
    }
    if (table === 'reviews') {
      return { ...r, createdAt: r.created_at };
    }
    if (table === 'messages') {
      return { ...r, exchangeId: r.exchange_id, senderId: r.sender_id, createdAt: r.created_at };
    }
    if (table === 'portfolio_uploads') {
      return {
        ...r,
        skillId: r.skill_id,
        originalName: r.original_name,
        mimeType: r.mime_type,
        sizeBytes: r.size_bytes,
        createdAt: r.created_at,
      };
    }
    if (table === 'moderation_reports') {
      return { ...r, createdAt: r.created_at, resolutionNotes: r.resolution_notes, resolvedAt: r.resolved_at };
    }
    return { ...r };
  }

  private handleUpdate(sql: string, params: unknown[]): QueryResult {
    // refresh_tokens
    if (/^UPDATE refresh_tokens SET revoked = TRUE WHERE user_id = \$1$/i.test(sql)) {
      let count = 0;
      for (const rt of this.tables.refresh_tokens) {
        if (rt.user_id === Number(params[0])) {
          rt.revoked = true;
          count++;
        }
      }
      return { rows: [], rowCount: count };
    }
    if (/^UPDATE refresh_tokens SET revoked = TRUE WHERE id = \$1$/i.test(sql)) {
      let count = 0;
      for (const rt of this.tables.refresh_tokens) {
        if (rt.id === Number(params[0])) {
          rt.revoked = true;
          count++;
        }
      }
      return { rows: [], rowCount: count };
    }
    if (/^UPDATE refresh_tokens SET revoked = TRUE WHERE token_hash = \$1$/i.test(sql)) {
      let count = 0;
      for (const rt of this.tables.refresh_tokens) {
        if (rt.token_hash === params[0]) {
          rt.revoked = true;
          count++;
        }
      }
      return { rows: [], rowCount: count };
    }

    // exchange_requests status update
    if (/^UPDATE exchange_requests SET status = \$1, updated_at = NOW\(\) WHERE id = \$2 AND status = \$3/i.test(sql)) {
      const [toStatus, id, fromStatus] = params;
      const row = this.tables.exchange_requests.find((e) => e.id === Number(id) && e.status === fromStatus);
      if (!row) return { rows: [], rowCount: 0 };
      row.status = toStatus;
      row.updated_at = nowIso();
      return { rows: [{ id: row.id, status: row.status, updatedAt: row.updated_at }], rowCount: 1 };
    }

    // moderation_reports update
    if (/^UPDATE moderation_reports SET status = \$1/i.test(sql)) {
      const [status, resolutionNotes, moderatorId, id] = params;
      const row = this.tables.moderation_reports.find((r) => r.id === Number(id));
      if (!row) return { rows: [], rowCount: 0 };
      row.status = status;
      row.resolution_notes = resolutionNotes;
      row.moderator_id = Number(moderatorId);
      if (status === 'RESOLVED' || status === 'DISMISSED') {
        row.resolved_at = nowIso();
      }
      return {
        rows: [{ id: row.id, status: row.status, resolutionNotes: row.resolution_notes, resolvedAt: row.resolved_at }],
        rowCount: 1,
      };
    }

    // users status (moderation)
    if (/^UPDATE users SET status = \$1 WHERE id = \$2 AND role = 'STUDENT'/i.test(sql)) {
      const [status, id] = params;
      const user = this.tables.users.find((u) => u.id === Number(id) && u.role === 'STUDENT');
      if (!user) return { rows: [], rowCount: 0 };
      user.status = status;
      return { rows: [{ id: user.id, name: user.name, email: user.email, status: user.status }], rowCount: 1 };
    }

    // users role (admin)
    if (/^UPDATE users SET role = \$1 WHERE id = \$2/i.test(sql)) {
      const [role, id] = params;
      const user = this.tables.users.find((u) => u.id === Number(id));
      if (!user) return { rows: [], rowCount: 0 };
      user.role = role;
      return { rows: [{ id: user.id, name: user.name, email: user.email, role: user.role }], rowCount: 1 };
    }

    // user_skills verified
    if (/^UPDATE user_skills SET verified = \$1 WHERE id = \$2/i.test(sql)) {
      const [verified, id] = params;
      const us = this.tables.user_skills.find((s) => s.id === Number(id));
      if (!us) return { rows: [], rowCount: 0 };
      us.verified = Boolean(verified);
      return { rows: [{ id: us.id, verified: us.verified }], rowCount: 1 };
    }

    // background_jobs updates
    if (/^UPDATE background_jobs SET status = 'RUNNING' WHERE id = \$1$/i.test(sql)) {
      const job = this.tables.background_jobs.find((j) => j.id === Number(params[0]));
      if (job) job.status = 'RUNNING';
      return { rows: [], rowCount: job ? 1 : 0 };
    }
    if (/^UPDATE background_jobs SET status = 'COMPLETED'/i.test(sql)) {
      const [summary, payloadJson, id] = params;
      const job = this.tables.background_jobs.find((j) => j.id === Number(id));
      if (job) {
        job.status = 'COMPLETED';
        job.result_summary = summary;
        job.payload_json = payloadJson;
        job.completed_at = nowIso();
      }
      return { rows: [], rowCount: job ? 1 : 0 };
    }
    if (/^UPDATE background_jobs SET status = 'FAILED'/i.test(sql)) {
      const [summary, id] = params;
      const job = this.tables.background_jobs.find((j) => j.id === Number(id));
      if (job) {
        job.status = 'FAILED';
        job.result_summary = summary;
        job.completed_at = nowIso();
      }
      return { rows: [], rowCount: job ? 1 : 0 };
    }

    // notifications read-all
    if (/^UPDATE notifications SET is_read = TRUE WHERE user_id = \$1$/i.test(sql)) {
      let count = 0;
      for (const n of this.tables.notifications) {
        if (n.user_id === Number(params[0])) {
          n.is_read = true;
          count++;
        }
      }
      return { rows: [], rowCount: count };
    }

    return { rows: [], rowCount: 0 };
  }

  private handleDelete(sql: string, params: unknown[]): QueryResult {
    if (/^DELETE FROM user_skills WHERE id = \$1 AND user_id = \$2$/i.test(sql)) {
      const id = Number(params[0]);
      const userId = Number(params[1]);
      const idx = this.tables.user_skills.findIndex((us) => us.id === id && us.user_id === userId);
      if (idx === -1) return { rows: [], rowCount: 0 };
      this.tables.user_skills.splice(idx, 1);
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }

  private handleSelect(sql: string, params: unknown[]): QueryResult {
    // ── Seed / Auth / Users ─────────────────────────────────────────────────
    if (/^SELECT COUNT\(\*\)::text AS cnt FROM users$/i.test(sql)) {
      return { rows: [{ cnt: String(this.tables.users.length) }], rowCount: 1 };
    }

    if (/^SELECT id FROM users WHERE email = \$1$/i.test(sql)) {
      const u = this.tables.users.find((x) => x.email === params[0]);
      return { rows: u ? [{ id: u.id }] : [], rowCount: u ? 1 : 0 };
    }

    if (/^SELECT \* FROM users WHERE email = \$1$/i.test(sql)) {
      const u = this.tables.users.find((x) => x.email === params[0]);
      return { rows: u ? [{ ...u }] : [], rowCount: u ? 1 : 0 };
    }

    if (/^SELECT password_hash FROM users WHERE email = \$1$/i.test(sql)) {
      const u = this.tables.users.find((x) => x.email === params[0]);
      return { rows: u ? [{ password_hash: u.password_hash }] : [], rowCount: u ? 1 : 0 };
    }

    if (/^SELECT id, name, email, role, status.*FROM users WHERE id = \$1$/i.test(sql)) {
      const u = this.tables.users.find((x) => x.id === Number(params[0]));
      return { rows: u ? [{ ...u }] : [], rowCount: u ? 1 : 0 };
    }

    if (/^SELECT id, name, email, role, university, major, bio, avatar_url, status, created_at FROM users WHERE id = \$1$/i.test(sql)) {
      const u = this.tables.users.find((x) => x.id === Number(params[0]));
      return { rows: u ? [{ ...u }] : [], rowCount: u ? 1 : 0 };
    }

    if (/^SELECT id FROM users WHERE id = \$1 AND role = 'STUDENT' AND status = 'ACTIVE'$/i.test(sql)) {
      const u = this.tables.users.find(
        (x) => x.id === Number(params[0]) && x.role === 'STUDENT' && x.status === 'ACTIVE',
      );
      return { rows: u ? [{ id: u.id }] : [], rowCount: u ? 1 : 0 };
    }

    if (/^SELECT id FROM users WHERE id = \$1$/i.test(sql)) {
      const u = this.tables.users.find((x) => x.id === Number(params[0]));
      return { rows: u ? [{ id: u.id }] : [], rowCount: u ? 1 : 0 };
    }

    if (/^SELECT id, name FROM users WHERE role = 'STUDENT' AND status = 'ACTIVE'$/i.test(sql)) {
      const rows = this.tables.users
        .filter((u) => u.role === 'STUDENT' && u.status === 'ACTIVE')
        .map((u) => ({ id: u.id, name: u.name }));
      return { rows, rowCount: rows.length };
    }

    if (/^SELECT id, user_id, expires_at, revoked FROM refresh_tokens WHERE token_hash = \$1$/i.test(sql)) {
      const rt = this.tables.refresh_tokens.find((r) => r.token_hash === params[0]);
      return { rows: rt ? [{ ...rt }] : [], rowCount: rt ? 1 : 0 };
    }

    // ── Skills & Categories ─────────────────────────────────────────────────
    if (/FROM skills s JOIN skill_categories c/i.test(sql)) {
      const rows = this.tables.skills
        .map((s) => {
          const c = this.tables.skill_categories.find((cat) => cat.id === s.category_id);
          return {
            id: s.id,
            name: s.name,
            description: s.description,
            categoryId: c?.id ?? s.category_id,
            categoryName: c?.name ?? '',
            categorySlug: c?.slug ?? '',
          };
        })
        .sort((a, b) => a.categoryName.localeCompare(b.categoryName) || a.name.localeCompare(b.name));
      return { rows, rowCount: rows.length };
    }

    if (/^SELECT id, name, slug, description FROM skill_categories ORDER BY name$/i.test(sql)) {
      const rows = [...this.tables.skill_categories].sort((a, b) => a.name.localeCompare(b.name));
      return { rows, rowCount: rows.length };
    }

    if (/^SELECT COUNT\(\*\)::text AS cnt FROM skills WHERE id = ANY\(\$1::int\[\]\)$/i.test(sql)) {
      const ids = new Set((params[0] as number[]).map(Number));
      const cnt = this.tables.skills.filter((s) => ids.has(s.id)).length;
      return { rows: [{ cnt: String(cnt) }], rowCount: 1 };
    }

    if (/^SELECT id FROM skills WHERE id = \$1$/i.test(sql)) {
      const s = this.tables.skills.find((x) => x.id === Number(params[0]));
      return { rows: s ? [{ id: s.id }] : [], rowCount: s ? 1 : 0 };
    }

    if (/WHERE us\.user_id = \$1 ORDER BY us\.type, s\.name$/i.test(sql)) {
      const userId = Number(params[0]);
      const rows = this.tables.user_skills
        .filter((us) => us.user_id === userId)
        .map((us) => {
          const s = this.tables.skills.find((sk) => sk.id === us.skill_id);
          const c = s ? this.tables.skill_categories.find((cat) => cat.id === s.category_id) : null;
          return {
            id: us.id,
            userSkillId: us.id,
            skillId: us.skill_id,
            skillName: s?.name ?? '',
            type: us.type,
            proficiency: us.proficiency,
            notes: us.notes,
            verified: us.verified,
            categoryName: c?.name ?? '',
            categorySlug: c?.slug ?? '',
          };
        })
        .sort((a, b) => a.type.localeCompare(b.type) || a.skillName.localeCompare(b.skillName));
      return { rows, rowCount: rows.length };
    }

    // ── Matching Engine Queries ─────────────────────────────────────────────
    if (/SELECT us\.skill_id, us\.type, s\.name AS skill_name FROM user_skills us/i.test(sql)) {
      const userId = Number(params[0]);
      const rows = this.tables.user_skills
        .filter((us) => us.user_id === userId)
        .map((us) => {
          const s = this.tables.skills.find((sk) => sk.id === us.skill_id);
          return { skill_id: us.skill_id, type: us.type, skill_name: s?.name ?? '' };
        });
      return { rows, rowCount: rows.length };
    }

    if (/COALESCE\(AVG\(r\.rating\), 0\)::text AS avg_rating/i.test(sql)) {
      const currentUserId = Number(params[0]);
      const rows = this.tables.users
        .filter((u) => u.role === 'STUDENT' && u.status === 'ACTIVE' && u.id !== currentUserId)
        .sort((a, b) => a.id - b.id)
        .map((u) => {
          const userReviews = this.tables.reviews.filter((r) => r.reviewee_id === u.id);
          const avg =
            userReviews.length > 0
              ? userReviews.reduce((acc, r) => acc + Number(r.rating), 0) / userReviews.length
              : 0;
          const completed = this.tables.exchange_requests.filter(
            (er) => (er.requester_id === u.id || er.recipient_id === u.id) && er.status === 'COMPLETED',
          ).length;
          return {
            id: u.id,
            name: u.name,
            university: u.university,
            major: u.major,
            bio: u.bio,
            avatar_url: u.avatar_url,
            avg_rating: String(avg),
            review_count: String(userReviews.length),
            completed_exchanges: String(completed),
          };
        });
      return { rows, rowCount: rows.length };
    }

    if (/WHERE us\.user_id = ANY\(\$1::int\[\]\)$/i.test(sql)) {
      const ids = new Set((params[0] as number[]).map(Number));
      const rows = this.tables.user_skills
        .filter((us) => ids.has(us.user_id))
        .map((us) => {
          const s = this.tables.skills.find((sk) => sk.id === us.skill_id);
          const c = s ? this.tables.skill_categories.find((cat) => cat.id === s.category_id) : null;
          return {
            user_id: us.user_id,
            id: us.id,
            skill_id: us.skill_id,
            skill_name: s?.name ?? '',
            category_name: c?.name ?? '',
            category_slug: c?.slug ?? '',
            type: us.type,
            proficiency: us.proficiency,
            notes: us.notes,
            verified: us.verified,
          };
        });
      return { rows, rowCount: rows.length };
    }

    // ── Exchanges, Sessions, Reviews ────────────────────────────────────────
    if (/FROM exchange_requests er WHERE \(er\.requester_id = \$1 OR er\.recipient_id = \$1\)/i.test(sql)) {
      const userId = Number(params[0]);
      const status = String(params[1]);
      const cnt = this.tables.exchange_requests.filter(
        (er) => (er.requester_id === userId || er.recipient_id === userId) && (status === 'ALL' || er.status === status),
      ).length;
      return { rows: [{ cnt: String(cnt) }], rowCount: 1 };
    }

    if (/FROM exchange_requests er JOIN users req/i.test(sql)) {
      const userId = Number(params[0]);
      const status = String(params[1]);
      const limit = Number(params[2]);
      const offset = Number(params[3]);
      const rows = this.tables.exchange_requests
        .filter(
          (er) => (er.requester_id === userId || er.recipient_id === userId) && (status === 'ALL' || er.status === status),
        )
        .sort(
          (a, b) =>
            new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime() || b.id - a.id,
        )
        .slice(offset, offset + limit)
        .map((er) => {
          const reqUser = this.tables.users.find((u) => u.id === er.requester_id);
          const recUser = this.tables.users.find((u) => u.id === er.recipient_id);
          const os = this.tables.skills.find((s) => s.id === er.offered_skill_id);
          const rs = this.tables.skills.find((s) => s.id === er.requested_skill_id);
          return {
            id: er.id,
            status: er.status,
            message: er.message,
            proposed_schedule: er.proposed_schedule,
            created_at: er.created_at,
            updated_at: er.updated_at,
            requester_id: er.requester_id,
            recipient_id: er.recipient_id,
            offered_skill_id: er.offered_skill_id,
            requested_skill_id: er.requested_skill_id,
            requesterName: reqUser?.name ?? '',
            requesterUniversity: reqUser?.university ?? '',
            requesterAvatar: reqUser?.avatar_url ?? '',
            recipientName: recUser?.name ?? '',
            recipientUniversity: recUser?.university ?? '',
            recipientAvatar: recUser?.avatar_url ?? '',
            offeredSkillName: os?.name ?? '',
            requestedSkillName: rs?.name ?? '',
          };
        });
      return { rows, rowCount: rows.length };
    }

    if (/FROM sessions WHERE exchange_id = ANY\(\$1::int\[\]\)/i.test(sql)) {
      const ids = new Set((params[0] as number[]).map(Number));
      const rows = this.tables.sessions
        .filter((s) => ids.has(s.exchange_id))
        .sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime())
        .map((s) => ({
          id: s.id,
          exchangeId: s.exchange_id,
          scheduledAt: formatScheduledAt(s.scheduled_at),
          durationMinutes: s.duration_minutes,
          meetingNotes: s.meeting_notes,
          status: s.status,
          createdAt: s.created_at,
        }));
      return { rows, rowCount: rows.length };
    }

    if (/FROM reviews WHERE exchange_id = ANY\(\$1::int\[\]\)/i.test(sql)) {
      const ids = new Set((params[0] as number[]).map(Number));
      const rows = this.tables.reviews
        .filter((r) => ids.has(r.exchange_id))
        .sort((a, b) => a.id - b.id)
        .map((r) => ({
          id: r.id,
          exchangeId: r.exchange_id,
          reviewerId: r.reviewer_id,
          revieweeId: r.reviewee_id,
          rating: r.rating,
          comment: r.comment,
          createdAt: r.created_at,
        }));
      return { rows, rowCount: rows.length };
    }

    if (/FROM exchange_requests WHERE status = 'PENDING' AND requester_id = \$1/i.test(sql)) {
      const [requesterId, recipientId, offeredId, requestedId] = params.map(Number);
      const found = this.tables.exchange_requests.find(
        (er) =>
          er.status === 'PENDING' &&
          er.requester_id === requesterId &&
          er.recipient_id === recipientId &&
          er.offered_skill_id === offeredId &&
          er.requested_skill_id === requestedId,
      );
      return { rows: found ? [{ id: found.id }] : [], rowCount: found ? 1 : 0 };
    }

    if (/FROM exchange_requests WHERE id = \$1$/i.test(sql)) {
      const er = this.tables.exchange_requests.find((x) => x.id === Number(params[0]));
      return { rows: er ? [{ ...er }] : [], rowCount: er ? 1 : 0 };
    }

    if (/^SELECT id FROM reviews WHERE exchange_id = \$1 AND reviewer_id = \$2$/i.test(sql)) {
      const r = this.tables.reviews.find(
        (x) => x.exchange_id === Number(params[0]) && x.reviewer_id === Number(params[1]),
      );
      return { rows: r ? [{ id: r.id }] : [], rowCount: r ? 1 : 0 };
    }

    // ── Messages ────────────────────────────────────────────────────────────
    if (/FROM messages m JOIN users u ON u\.id = m\.sender_id WHERE m\.exchange_id = \$1/i.test(sql)) {
      const exchangeId = Number(params[0]);
      const rows = this.tables.messages
        .filter((m) => m.exchange_id === exchangeId)
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || a.id - b.id)
        .map((m) => {
          const u = this.tables.users.find((user) => user.id === m.sender_id);
          return {
            id: m.id,
            exchangeId: m.exchange_id,
            senderId: m.sender_id,
            senderName: u?.name ?? '',
            body: m.body,
            createdAt: m.created_at,
          };
        });
      return { rows, rowCount: rows.length };
    }

    // ── Portfolio Uploads ───────────────────────────────────────────────────
    if (/FROM portfolio_uploads pu JOIN skills s/i.test(sql)) {
      const userId = Number(params[0]);
      const rows = this.tables.portfolio_uploads
        .filter((pu) => pu.user_id === userId)
        .sort((a, b) => b.id - a.id)
        .map((pu) => {
          const s = this.tables.skills.find((sk) => sk.id === pu.skill_id);
          return {
            id: pu.id,
            skillId: pu.skill_id,
            skillName: s?.name ?? '',
            originalName: pu.original_name,
            mimeType: pu.mime_type,
            sizeBytes: pu.size_bytes,
            createdAt: pu.created_at,
          };
        });
      return { rows, rowCount: rows.length };
    }

    if (/^SELECT user_id, original_name, mime_type, file_data FROM portfolio_uploads WHERE id = \$1$/i.test(sql)) {
      const pu = this.tables.portfolio_uploads.find((x) => x.id === Number(params[0]));
      return { rows: pu ? [{ ...pu }] : [], rowCount: pu ? 1 : 0 };
    }

    // ── Moderation ──────────────────────────────────────────────────────────
    if (/^SELECT COUNT\(\*\)::text AS cnt FROM moderation_reports WHERE/i.test(sql)) {
      const status = String(params[0]);
      const cnt = this.tables.moderation_reports.filter((r) => status === 'ALL' || r.status === status).length;
      return { rows: [{ cnt: String(cnt) }], rowCount: 1 };
    }

    if (/FROM moderation_reports mr JOIN users reporter/i.test(sql)) {
      const status = String(params[0]);
      const limit = Number(params[1]);
      const offset = Number(params[2]);
      const rows = this.tables.moderation_reports
        .filter((mr) => status === 'ALL' || mr.status === status)
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime() || b.id - a.id)
        .slice(offset, offset + limit)
        .map((mr) => {
          const reporter = this.tables.users.find((u) => u.id === mr.reporter_id);
          const reported = this.tables.users.find((u) => u.id === mr.reported_user_id);
          const moderator = mr.moderator_id ? this.tables.users.find((u) => u.id === mr.moderator_id) : null;
          return {
            ...mr,
            reporterName: reporter?.name ?? '',
            reporterEmail: reporter?.email ?? '',
            reportedUserName: reported?.name ?? '',
            reportedUserEmail: reported?.email ?? '',
            reportedUserStatus: reported?.status ?? 'ACTIVE',
            moderatorName: moderator?.name ?? null,
          };
        });
      return { rows, rowCount: rows.length };
    }

    if (/WHERE us\.type = 'OFFER' ORDER BY us\.verified, us\.created_at DESC/i.test(sql)) {
      const rows = this.tables.user_skills
        .filter((us) => us.type === 'OFFER')
        .sort((a, b) => Number(a.verified) - Number(b.verified) || b.id - a.id)
        .map((us) => {
          const u = this.tables.users.find((user) => user.id === us.user_id);
          const s = this.tables.skills.find((sk) => sk.id === us.skill_id);
          return {
            userSkillId: us.id,
            proficiency: us.proficiency,
            notes: us.notes,
            verified: us.verified,
            createdAt: us.created_at,
            userId: u?.id ?? us.user_id,
            userName: u?.name ?? '',
            university: u?.university ?? '',
            skillName: s?.name ?? '',
          };
        });
      return { rows, rowCount: rows.length };
    }

    // ── Admin Analytics & Users & Jobs ──────────────────────────────────────
    if (/^SELECT role, COUNT\(\*\)::text AS count FROM users GROUP BY role$/i.test(sql)) {
      const map = new Map<string, number>();
      for (const u of this.tables.users) map.set(u.role, (map.get(u.role) ?? 0) + 1);
      const rows = Array.from(map.entries()).map(([role, count]) => ({ role, count: String(count) }));
      return { rows, rowCount: rows.length };
    }

    if (/^SELECT status, COUNT\(\*\)::text AS count FROM exchange_requests GROUP BY status$/i.test(sql)) {
      const map = new Map<string, number>();
      for (const e of this.tables.exchange_requests) map.set(e.status, (map.get(e.status) ?? 0) + 1);
      const rows = Array.from(map.entries()).map(([status, count]) => ({ status, count: String(count) }));
      return { rows, rowCount: rows.length };
    }

    if (/FROM skills s LEFT JOIN user_skills us/i.test(sql)) {
      const rows = this.tables.skills
        .map((s) => ({
          name: s.name,
          count: String(this.tables.user_skills.filter((us) => us.skill_id === s.id).length),
        }))
        .sort((a, b) => Number(b.count) - Number(a.count))
        .slice(0, 10);
      return { rows, rowCount: rows.length };
    }

    if (/FROM reviews$/i.test(sql)) {
      const count = this.tables.reviews.length;
      const avg =
        count > 0 ? String(this.tables.reviews.reduce((a, r) => a + Number(r.rating), 0) / count) : null;
      return { rows: [{ count: String(count), avg, avgrating: avg }], rowCount: 1 };
    }

    if (/AS "totalUsers"/i.test(sql)) {
      const avg =
        this.tables.reviews.length > 0
          ? this.tables.reviews.reduce((a, r) => a + Number(r.rating), 0) / this.tables.reviews.length
          : 0;
      return {
        rows: [
          {
            totalUsers: String(this.tables.users.length),
            totalStudents: String(
              this.tables.users.filter((u) => u.role === 'STUDENT' && u.status === 'ACTIVE').length,
            ),
            totalExchanges: String(this.tables.exchange_requests.length),
            completedExchanges: String(
              this.tables.exchange_requests.filter((e) => e.status === 'COMPLETED').length,
            ),
            activeExchanges: String(
              this.tables.exchange_requests.filter((e) => e.status === 'ACCEPTED').length,
            ),
            openReports: String(
              this.tables.moderation_reports.filter((r) => r.status === 'OPEN' || r.status === 'IN_REVIEW').length,
            ),
            averageRating: String(avg),
          },
        ],
        rowCount: 1,
      };
    }

    if (/FROM skill_categories c LEFT JOIN skills s/i.test(sql)) {
      const rows = [...this.tables.skill_categories]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => {
          const skillIds = new Set(this.tables.skills.filter((s) => s.category_id === c.id).map((s) => s.id));
          const offered = this.tables.user_skills.filter(
            (us) => skillIds.has(us.skill_id) && us.type === 'OFFER',
          ).length;
          const wanted = this.tables.user_skills.filter(
            (us) => skillIds.has(us.skill_id) && us.type === 'WANT',
          ).length;
          return { category: c.name, offered: String(offered), wanted: String(wanted) };
        });
      return { rows, rowCount: rows.length };
    }

    if (/FROM exchange_requests WHERE created_at >= NOW\(\) - INTERVAL '7 days'/i.test(sql)) {
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const map = new Map<string, number>();
      for (const e of this.tables.exchange_requests) {
        const ts = new Date(e.created_at).getTime();
        if (ts >= cutoff) {
          const day = new Date(ts).toISOString().slice(0, 10);
          map.set(day, (map.get(day) ?? 0) + 1);
        }
      }
      const rows = Array.from(map.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, exchanges]) => ({ date, exchanges: String(exchanges) }));
      return { rows, rowCount: rows.length };
    }

    if (/FROM users WHERE name ILIKE \$3 OR email ILIKE \$3/i.test(sql)) {
      const limit = Number(params[0]);
      const offset = Number(params[1]);
      const term = String(params[2] ?? '').replace(/%/g, '').toLowerCase();
      const rows = this.tables.users
        .filter((u) => !term || u.name.toLowerCase().includes(term) || u.email.toLowerCase().includes(term))
        .sort((a, b) => a.id - b.id)
        .slice(offset, offset + limit)
        .map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role,
          university: u.university,
          major: u.major,
          status: u.status,
          createdAt: u.created_at,
        }));
      return { rows, rowCount: rows.length };
    }

    if (/FROM users WHERE name ILIKE \$1 OR email ILIKE \$1/i.test(sql)) {
      const term = String(params[0] ?? '').replace(/%/g, '').toLowerCase();
      const cnt = this.tables.users.filter(
        (u) => !term || u.name.toLowerCase().includes(term) || u.email.toLowerCase().includes(term),
      ).length;
      return { rows: [{ cnt: String(cnt) }], rowCount: 1 };
    }

    if (/FROM background_jobs j JOIN users u ON u\.id = j\.triggered_by/i.test(sql)) {
      const rows = [...this.tables.background_jobs]
        .sort((a, b) => b.id - a.id)
        .slice(0, 50)
        .map((j) => {
          const u = this.tables.users.find((user) => user.id === j.triggered_by);
          return { ...j, triggeredByName: u?.name ?? '' };
        });
      return { rows, rowCount: rows.length };
    }

    if (/^SELECT \* FROM background_jobs WHERE id = \$1$/i.test(sql)) {
      const job = this.tables.background_jobs.find((j) => j.id === Number(params[0]));
      return { rows: job ? [{ ...job }] : [], rowCount: job ? 1 : 0 };
    }

    if (/FROM user_skills my_want JOIN user_skills peer_offer/i.test(sql)) {
      const studentId = Number(params[0]);
      const myWantIds = new Set(
        this.tables.user_skills
          .filter((us) => us.user_id === studentId && us.type === 'WANT')
          .map((us) => us.skill_id),
      );
      const myOfferIds = new Set(
        this.tables.user_skills
          .filter((us) => us.user_id === studentId && us.type === 'OFFER')
          .map((us) => us.skill_id),
      );
      const matchedPeers = new Set<number>();
      for (const peer of this.tables.users) {
        if (peer.id === studentId || peer.status !== 'ACTIVE') continue;
        const peerSkills = this.tables.user_skills.filter((us) => us.user_id === peer.id);
        const peerTeachesMe = peerSkills.some((us) => us.type === 'OFFER' && myWantIds.has(us.skill_id));
        const peerWantsMine = peerSkills.some((us) => us.type === 'WANT' && myOfferIds.has(us.skill_id));
        if (peerTeachesMe && peerWantsMine) matchedPeers.add(peer.id);
      }
      return { rows: [{ cnt: String(matchedPeers.size) }], rowCount: 1 };
    }

    // ── Notifications ───────────────────────────────────────────────────────
    if (/FROM notifications WHERE user_id = \$1/i.test(sql)) {
      const userId = Number(params[0]);
      const rows = this.tables.notifications
        .filter((n) => n.user_id === userId)
        .sort((a, b) => b.id - a.id)
        .slice(0, 30)
        .map((n) => ({
          id: n.id,
          title: n.title,
          body: n.body,
          type: n.type,
          isRead: Boolean(n.is_read),
          createdAt: n.created_at,
        }));
      return { rows, rowCount: rows.length };
    }

    return { rows: [], rowCount: 0 };
  }
}
