import request from 'supertest';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { createDatabase, runMigrations, type DbInstance } from '../src/server/db.js';
import { DEMO_PASSWORD, seedDatabase } from '../src/server/seed.js';

/**
 * Integration tests require a live PostgreSQL instance.
 * CI provides one via GitHub Actions services.
 * Locally set DATABASE_URL or use the default local connection string.
 */
const TEST_DATABASE_URL =
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL ||
  'postgresql://postgres:postgres@127.0.0.1:5432/reskill_test';

describe('ReSkill Full-Stack API & Business Logic Suite (PostgreSQL)', () => {
  let db: DbInstance;
  let app: ReturnType<typeof createApp>;

  let studentToken = '';
  let studentRefreshToken = '';
  let omarToken = '';
  let moderatorToken = '';
  let adminToken = '';
  let mayaId = 0;
  let omarId = 0;
  let adminId = 0;

  beforeAll(async () => {
    // SAFETY: this suite TRUNCATEs every table. Never let it run against a real/production DB.
    const dbUrl = new URL(TEST_DATABASE_URL);
    const dbName = dbUrl.pathname.replace('/', '');
    const isLocalHost = ['localhost', '127.0.0.1', '::1', 'postgres'].includes(dbUrl.hostname);
    if (!(isLocalHost || dbName.endsWith('_test')) && process.env.ALLOW_DB_WIPE !== 'true') {
      throw new Error(
        `Refusing to wipe database "${dbName}" on ${dbUrl.hostname}. Use a local/_test database for tests.`,
      );
    }
    db = createDatabase(TEST_DATABASE_URL);
    // Wipe tables for a clean test run (order respects FKs)
    await db.query(`
      TRUNCATE
        notifications, background_jobs, portfolio_uploads, moderation_reports,
        reviews, messages, sessions, exchange_requests, user_skills,
        skills, skill_categories, refresh_tokens, users
      RESTART IDENTITY CASCADE
    `).catch(async () => {
      // Tables may not exist yet
      await runMigrations(db);
      await db.query(`
        TRUNCATE
          notifications, background_jobs, portfolio_uploads, moderation_reports,
          reviews, messages, sessions, exchange_requests, user_skills,
          skills, skill_categories, refresh_tokens, users
        RESTART IDENTITY CASCADE
      `);
    });
    await runMigrations(db);
    await seedDatabase(db);
    app = createApp(db, { enableRateLimit: false });

    const mayaRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'student@reskill.edu', password: DEMO_PASSWORD });
    studentToken = mayaRes.body.accessToken;
    studentRefreshToken = mayaRes.body.refreshToken;
    mayaId = mayaRes.body.user.id;

    const omarRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'omar.hassan@reskill.edu', password: DEMO_PASSWORD });
    omarToken = omarRes.body.accessToken;
    omarId = omarRes.body.user.id;

    const modRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'moderator@reskill.edu', password: DEMO_PASSWORD });
    moderatorToken = modRes.body.accessToken;

    const adminRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@reskill.edu', password: DEMO_PASSWORD });
    adminToken = adminRes.body.accessToken;
    adminId = adminRes.body.user.id;
  }, 60_000);

  afterAll(async () => {
    await db.end();
  });

  it('1. GET /api/health reports healthy status and PostgreSQL connection', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('connected');
    expect(res.body.engine).toBe('postgresql');
  });

  it('2. POST /api/v1/auth/register creates a new student account with hashed password', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      name: 'Hana Mostafa',
      email: 'hana.mostafa@reskill.edu',
      password: 'StrongPassword123!',
      university: 'Cairo University',
      major: 'Computer Engineering',
    });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('STUDENT');
    expect(res.body.accessToken).toBeTruthy();

    const dbUser = await db.query(
      'SELECT password_hash FROM users WHERE email = $1',
      ['hana.mostafa@reskill.edu'],
    );
    expect(dbUser.rows[0].password_hash).not.toBe('StrongPassword123!');
    expect(dbUser.rows[0].password_hash.startsWith('$2')).toBe(true);
  });

  it('3. POST /api/v1/auth/register rejects duplicate email with 409', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      name: 'Duplicate User',
      email: 'student@reskill.edu',
      password: 'StrongPassword123!',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_EXISTS');
  });

  it('4. POST /api/v1/auth/login rejects invalid credentials with 401', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'student@reskill.edu', password: 'WrongPassword!' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('5. POST /api/v1/auth/login returns JWT for valid student credentials', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'student@reskill.edu', password: DEMO_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.user.role).toBe('STUDENT');
  });

  it('6. POST /api/v1/auth/refresh rotates refresh token', async () => {
    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: studentRefreshToken });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.refreshToken).toBeTruthy();
    expect(res.body.refreshToken).not.toBe(studentRefreshToken);
  });

  it('7. GET /api/v1/auth/me returns current user profile', async () => {
    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('student@reskill.edu');
  });

  it('8. GET /api/v1/skills returns the skill catalog', async () => {
    const res = await request(app).get('/api/v1/skills');
    expect(res.status).toBe(200);
    expect(res.body.skills.length).toBeGreaterThanOrEqual(8);
  });

  it('9. GET /api/v1/skills/my returns authenticated user skills', async () => {
    const res = await request(app)
      .get('/api/v1/skills/my')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(res.status).toBe(200);
    expect(res.body.skills.length).toBeGreaterThan(0);
  });

  it('10. GET /api/v1/matches returns paginated reciprocal matches', async () => {
    const res = await request(app)
      .get('/api/v1/matches?page=1&limit=10')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(res.status).toBe(200);
    expect(res.body.items).toBeDefined();
    expect(res.body.pagination).toBeDefined();
    // Maya should find Omar as reciprocal (Photoshop ↔ Python)
    const omar = res.body.items.find((m: { name: string }) => m.name.includes('Omar'));
    expect(omar).toBeTruthy();
    expect(omar.matchCategory).toBe('RECIPROCAL');
  });

  it('11. GET /api/v1/exchanges lists user exchanges', async () => {
    const res = await request(app)
      .get('/api/v1/exchanges')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(res.status).toBe(200);
    expect(res.body.exchanges.length).toBeGreaterThan(0);
  });

  it('12. POST /api/v1/exchanges creates a new exchange request', async () => {
    // Get Omar's id from matches
    const matches = await request(app)
      .get('/api/v1/matches')
      .set('Authorization', `Bearer ${studentToken}`);
    const omar = matches.body.items.find((m: { name: string }) => m.name.includes('Omar'));
    expect(omar).toBeTruthy();

    const skills = await request(app).get('/api/v1/skills');
    const photoshop = skills.body.skills.find((s: { name: string }) => s.name.includes('Photoshop'));
    const python = skills.body.skills.find((s: { name: string }) => s.name.includes('Python'));

    const res = await request(app)
      .post('/api/v1/exchanges')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        recipientId: omar.id,
        offeredSkillId: photoshop.id,
        requestedSkillId: python.id,
        proposedSchedule: 'Fridays 14:00',
        message: 'Test exchange from automated suite',
      });
    expect(res.status).toBe(201);
    expect(res.body.exchange.id).toBeTruthy();
  });

  it('13. GET /api/v1/moderation/reports requires MODERATOR or ADMIN role', async () => {
    const denied = await request(app)
      .get('/api/v1/moderation/reports')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(denied.status).toBe(403);

    const allowed = await request(app)
      .get('/api/v1/moderation/reports')
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(allowed.status).toBe(200);
    expect(allowed.body.reports).toBeDefined();
  });

  it('14. GET /api/v1/admin/analytics returns aggregated metrics for ADMIN', async () => {
    const denied = await request(app)
      .get('/api/v1/admin/analytics')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(denied.status).toBe(403);

    const res = await request(app)
      .get('/api/v1/admin/analytics')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.usersByRole).toBeDefined();
    expect(res.body.exchangesByStatus).toBeDefined();
    expect(res.body.topSkills).toBeDefined();
  });

  it('15. POST /api/v1/admin/jobs/trigger enqueues a background job', async () => {
    const res = await request(app)
      .post('/api/v1/admin/jobs/trigger')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ jobType: 'ANALYTICS_EXPORT' });
    expect(res.status).toBe(202);
    expect(res.body.job).toBeTruthy();
    expect(['QUEUED', 'RUNNING', 'COMPLETED']).toContain(res.body.job.status);
  });

  it('16. GET /api/v1/notifications returns user notifications', async () => {
    const res = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.notifications)).toBe(true);
  });

  it('17. Protected routes reject missing Authorization header', async () => {
    const res = await request(app).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
  });

  it('18. Omar (student) can list his exchanges', async () => {
    const res = await request(app)
      .get('/api/v1/exchanges')
      .set('Authorization', `Bearer ${omarToken}`);
    expect(res.status).toBe(200);
    expect(res.body.exchanges).toBeDefined();
  });
  // ── Hardening tests: API contract, validation, state machine, RBAC ──────────
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  let lifecycleExchangeId = 0;

  it('19. Unknown /api route returns a JSON 404 (not the React page)', async () => {
    const res = await request(app).get('/api/v1/this-route-does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
  });

  it('20. Malformed JSON body returns 400 INVALID_JSON', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('21. Non-numeric path id returns 400 INVALID_ID (not a 500)', async () => {
    const res = await request(app)
      .patch('/api/v1/exchanges/abc/status')
      .set(auth(studentToken))
      .send({ status: 'CANCELLED' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_ID');
  });

  it('22. Validation errors return 400 with field details', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'A', email: 'not-an-email', password: '123' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toBeDefined();
  });

  it('23. A look-alike Origin (localhost.evil.com) is rejected by CORS', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'https://localhost.evil.com');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CORS_FORBIDDEN');
  });

  it('24. Duplicate pending exchange request returns 409', async () => {
    const matches = await request(app).get('/api/v1/matches').set(auth(studentToken));
    const omar = matches.body.items.find((m: { name: string }) => m.name.includes('Omar'));
    const skills = await request(app).get('/api/v1/skills');
    const photoshop = skills.body.skills.find((s: { name: string }) => s.name.includes('Photoshop'));
    const python = skills.body.skills.find((s: { name: string }) => s.name.includes('Python'));
    const res = await request(app)
      .post('/api/v1/exchanges')
      .set(auth(studentToken))
      .send({ recipientId: omar.id, offeredSkillId: photoshop.id, requestedSkillId: python.id });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_REQUEST');
  });

  it('25. Exchange with a non-existent recipient or skill returns 404', async () => {
    const res = await request(app)
      .post('/api/v1/exchanges')
      .set(auth(studentToken))
      .send({ recipientId: 999999, offeredSkillId: 1, requestedSkillId: 2 });
    expect(res.status).toBe(404);
  });

  it('26. Exchange lifecycle: requester cannot accept their own proposal (409)', async () => {
    const skills = await request(app).get('/api/v1/skills');
    const photoshop = skills.body.skills.find((s: { name: string }) => s.name.includes('Photoshop'));
    const python = skills.body.skills.find((s: { name: string }) => s.name.includes('Python'));
    // Omar proposes to Maya (reverse direction of test 12)
    const created = await request(app)
      .post('/api/v1/exchanges')
      .set(auth(omarToken))
      .send({ recipientId: mayaId, offeredSkillId: python.id, requestedSkillId: photoshop.id });
    expect(created.status).toBe(201);
    lifecycleExchangeId = created.body.exchange.id;

    const selfAccept = await request(app)
      .patch(`/api/v1/exchanges/${lifecycleExchangeId}/status`)
      .set(auth(omarToken))
      .send({ status: 'ACCEPTED' });
    expect(selfAccept.status).toBe(409);
    expect(selfAccept.body.error.code).toBe('INVALID_STATUS_TRANSITION');
  });

  it('27. Non-participant (moderator) cannot change an exchange (403)', async () => {
    const res = await request(app)
      .patch(`/api/v1/exchanges/${lifecycleExchangeId}/status`)
      .set(auth(moderatorToken))
      .send({ status: 'ACCEPTED' });
    expect(res.status).toBe(403);
  });

  it('28. Sessions and reviews are blocked until the right exchange state', async () => {
    const early = await request(app)
      .post(`/api/v1/exchanges/${lifecycleExchangeId}/sessions`)
      .set(auth(studentToken))
      .send({ scheduledAt: '2030-01-01T10:00:00Z', durationMinutes: 60 });
    expect(early.status).toBe(409);

    const accept = await request(app)
      .patch(`/api/v1/exchanges/${lifecycleExchangeId}/status`)
      .set(auth(studentToken))
      .send({ status: 'ACCEPTED' });
    expect(accept.status).toBe(200);

    const badDate = await request(app)
      .post(`/api/v1/exchanges/${lifecycleExchangeId}/sessions`)
      .set(auth(studentToken))
      .send({ scheduledAt: 'not-a-date', durationMinutes: 60 });
    expect(badDate.status).toBe(400);

    const session = await request(app)
      .post(`/api/v1/exchanges/${lifecycleExchangeId}/sessions`)
      .set(auth(studentToken))
      .send({ scheduledAt: '2030-01-01T10:00:00Z', durationMinutes: 60 });
    expect(session.status).toBe(201);

    const earlyReview = await request(app)
      .post(`/api/v1/exchanges/${lifecycleExchangeId}/reviews`)
      .set(auth(studentToken))
      .send({ rating: 5, comment: 'too early' });
    expect(earlyReview.status).toBe(409);
  });

  it('29. Completed exchange: one review per reviewer, invalid transitions rejected', async () => {
    const done = await request(app)
      .patch(`/api/v1/exchanges/${lifecycleExchangeId}/status`)
      .set(auth(studentToken))
      .send({ status: 'COMPLETED' });
    expect(done.status).toBe(200);

    const review = await request(app)
      .post(`/api/v1/exchanges/${lifecycleExchangeId}/reviews`)
      .set(auth(studentToken))
      .send({ rating: 5, comment: 'Great swap' });
    expect(review.status).toBe(201);

    const again = await request(app)
      .post(`/api/v1/exchanges/${lifecycleExchangeId}/reviews`)
      .set(auth(studentToken))
      .send({ rating: 4, comment: 'second try' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_REVIEWED');

    const reopen = await request(app)
      .patch(`/api/v1/exchanges/${lifecycleExchangeId}/status`)
      .set(auth(omarToken))
      .send({ status: 'CANCELLED' });
    expect(reopen.status).toBe(409);
  });

  it('30. GET /exchanges paginates in SQL and rejects an invalid status filter', async () => {
    const res = await request(app).get('/api/v1/exchanges?limit=1&page=1').set(auth(studentToken));
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBe(1);
    expect(res.body.pagination.limit).toBe(1);
    expect(res.body.pagination.total).toBeGreaterThan(1);

    const bad = await request(app).get('/api/v1/exchanges?status=BANANA').set(auth(studentToken));
    expect(bad.status).toBe(400);
  });

  it('31. Admin-only routes reject students and admins cannot change their own role', async () => {
    const denied = await request(app).get('/api/v1/admin/users').set(auth(studentToken));
    expect(denied.status).toBe(403);

    const self = await request(app)
      .patch(`/api/v1/admin/users/${adminId}/role`)
      .set(auth(adminToken))
      .send({ role: 'STUDENT' });
    expect(self.status).toBe(400);
    expect(self.body.error.code).toBe('CANNOT_CHANGE_OWN_ROLE');

    const ok = await request(app).get('/api/v1/admin/users?page=1&limit=5').set(auth(adminToken));
    expect(ok.status).toBe(200);
    expect(ok.body.pagination.limit).toBe(5);
  });

  it('32. Portfolio upload is stored in the DB and only owner/staff can download it', async () => {
    const skills = await request(app).get('/api/v1/skills');
    const photoshop = skills.body.skills.find((s: { name: string }) => s.name.includes('Photoshop'));

    const up = await request(app)
      .post('/api/v1/uploads/portfolio')
      .set(auth(studentToken))
      .field('skillId', String(photoshop.id))
      .attach('file', Buffer.from('hello portfolio'), { filename: 'ملف.txt', contentType: 'text/plain' });
    expect(up.status).toBe(201);

    const own = await request(app).get(`/api/v1/uploads/portfolio/${up.body.upload.id}/file`).set(auth(studentToken));
    expect(own.status).toBe(200);
    expect(own.text).toBe('hello portfolio');

    const other = await request(app).get(`/api/v1/uploads/portfolio/${up.body.upload.id}/file`).set(auth(omarToken));
    expect(other.status).toBe(403);

    const badType = await request(app)
      .post('/api/v1/uploads/portfolio')
      .set(auth(studentToken))
      .field('skillId', String(photoshop.id))
      .attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'x.html', contentType: 'text/html' });
    expect(badType.status).toBe(400);
    expect(badType.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
  });

  it('33. Re-using a rotated refresh token is rejected and revokes the session', async () => {
    // studentRefreshToken was already rotated in test 6
    const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: studentRefreshToken });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('REFRESH_TOKEN_REUSED');
  });
});
