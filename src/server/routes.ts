import crypto from 'node:crypto';
import path from 'node:path';
import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { config } from './config.js';
import type { DbInstance } from './db.js';
import { query, queryOne } from './db.js';
import { enqueueAndRunJob } from './jobs.js';
import { findStudentMatches } from './matching.js';
import {
  AppError,
  authenticate,
  generateRefreshToken,
  hashPassword,
  hashToken,
  parseId,
  requireRole,
  sanitizeText,
  signAccessToken,
  verifyPassword,
  type UserRole,
} from './security.js';
import { realtimeHub } from './ws.js';

function parseBody<T>(schema: z.ZodSchema<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request payload', result.error.flatten());
  }
  return result.data;
}

function setRefreshCookie(req: Request, res: Response, rawToken: string): void {
  const isHttps =
    config.appUrl.startsWith('https://') ||
    config.nodeEnv === 'production' ||
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https';
  res.cookie('reskill_refresh_token', rawToken, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    maxAge: config.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
    path: '/api/v1/auth',
  });
}

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

export function createApiRouter(db: DbInstance): Router {
  const router = Router();

  const upload = multer({
    // Files are kept in PostgreSQL (BYTEA) so they survive redeploys on hosts
    // with an ephemeral disk (Render / Railway free tiers).
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const allowed = new Set([
        'image/jpeg',
        'image/png',
        'image/webp',
        'application/pdf',
        'text/plain',
      ]);
      if (!allowed.has(file.mimetype)) {
        cb(new AppError(400, 'UNSUPPORTED_FILE_TYPE', 'Only JPEG, PNG, WEBP, PDF, or TXT files are allowed'));
        return;
      }
      cb(null, true);
    },
  });

  // ── Health ───────────────────────────────────────────────────────────────
  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const row = await queryOne<{ ok: number }>(db, 'SELECT 1 AS ok');
      res.json({
        status: 'ok',
        database: row?.ok === 1 ? 'connected' : 'error',
        engine: 'postgresql',
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    }),
  );

  // ── Auth ─────────────────────────────────────────────────────────────────
  const registerSchema = z.object({
    name: z.string().min(2).max(80),
    email: z.string().email().max(120),
    password: z.string().min(8).max(120),
    university: z.string().min(2).max(120).optional().default(''),
    major: z.string().min(2).max(120).optional().default(''),
    bio: z.string().max(500).optional().default(''),
  });

  router.post(
    '/auth/register',
    asyncHandler(async (req, res) => {
      const data = parseBody(registerSchema, req.body);
      const normalizedEmail = data.email.trim().toLowerCase();
      const existing = await queryOne(db, 'SELECT id FROM users WHERE email = $1', [normalizedEmail]);
      if (existing) {
        throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
      }

      const passwordHash = hashPassword(data.password);
      const user = await queryOne<{
        id: number;
        name: string;
        email: string;
        role: UserRole;
        university: string;
        major: string;
        bio: string;
        avatar_url: string;
        status: string;
        created_at: string;
      }>(
        db,
        `INSERT INTO users (name, email, password_hash, role, university, major, bio, status)
         VALUES ($1, $2, $3, 'STUDENT', $4, $5, $6, 'ACTIVE')
         RETURNING id, name, email, role, university, major, bio, avatar_url, status, created_at`,
        [
          sanitizeText(data.name),
          normalizedEmail,
          passwordHash,
          sanitizeText(data.university),
          sanitizeText(data.major),
          sanitizeText(data.bio),
        ],
      );

      if (!user) throw new AppError(500, 'REGISTER_FAILED', 'Could not create user');

      const accessToken = signAccessToken({
        sub: user.id,
        email: user.email,
        role: user.role,
        name: user.name,
      });
      const refresh = generateRefreshToken();
      await db.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
        [user.id, refresh.hash, refresh.expiresAt],
      );
      setRefreshCookie(req, res, refresh.raw);

      res.status(201).json({
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          university: user.university,
          major: user.major,
          bio: user.bio,
          avatarUrl: user.avatar_url,
          status: user.status,
          createdAt: user.created_at,
        },
        accessToken,
        refreshToken: refresh.raw,
      });
    }),
  );

  const loginSchema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
  });

  router.post(
    '/auth/login',
    asyncHandler(async (req, res) => {
      const data = parseBody(loginSchema, req.body);
      const normalizedEmail = data.email.trim().toLowerCase();
      const user = await queryOne<{
        id: number;
        name: string;
        email: string;
        role: UserRole;
        password_hash: string;
        status: string;
        university: string;
        major: string;
        bio: string;
        avatar_url: string;
      }>(db, 'SELECT * FROM users WHERE email = $1', [normalizedEmail]);

      if (!user || !verifyPassword(data.password, user.password_hash)) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }
      if (user.status === 'SUSPENDED') {
        throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account has been suspended');
      }

      const accessToken = signAccessToken({
        sub: user.id,
        email: user.email,
        role: user.role,
        name: user.name,
      });
      const refresh = generateRefreshToken();
      await db.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
        [user.id, refresh.hash, refresh.expiresAt],
      );
      setRefreshCookie(req, res, refresh.raw);

      res.json({
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          university: user.university,
          major: user.major,
          bio: user.bio,
          avatarUrl: user.avatar_url,
          status: user.status,
        },
        accessToken,
        refreshToken: refresh.raw,
      });
    }),
  );

  router.post(
    '/auth/refresh',
    asyncHandler(async (req, res) => {
      const raw =
        (req.cookies?.reskill_refresh_token as string | undefined) ||
        (req.body?.refreshToken as string | undefined);
      if (!raw) {
        throw new AppError(401, 'NO_REFRESH_TOKEN', 'Refresh token is required');
      }

      const tokenHash = hashToken(raw);
      const stored = await queryOne<{
        id: number;
        user_id: number;
        expires_at: string;
        revoked: boolean;
      }>(
        db,
        `SELECT id, user_id, expires_at, revoked FROM refresh_tokens
         WHERE token_hash = $1`,
        [tokenHash],
      );

      if (stored && stored.revoked) {
        // A rotated token was presented again: assume theft and kill every session of that user.
        await db.query(`UPDATE refresh_tokens SET revoked = TRUE WHERE user_id = $1`, [stored.user_id]);
        throw new AppError(401, 'REFRESH_TOKEN_REUSED', 'Refresh token was already used. Please log in again.');
      }
      if (!stored || new Date(stored.expires_at) < new Date()) {
        throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired');
      }

      // Rotate: revoke old, issue new
      await db.query(`UPDATE refresh_tokens SET revoked = TRUE WHERE id = $1`, [stored.id]);

      const user = await queryOne<{
        id: number;
        name: string;
        email: string;
        role: UserRole;
        status: string;
        university: string;
        major: string;
        bio: string;
        avatar_url: string;
      }>(db, 'SELECT id, name, email, role, status, university, major, bio, avatar_url FROM users WHERE id = $1', [
        stored.user_id,
      ]);

      if (!user || user.status === 'SUSPENDED') {
        throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Account is not active');
      }

      const accessToken = signAccessToken({
        sub: user.id,
        email: user.email,
        role: user.role,
        name: user.name,
      });
      const refresh = generateRefreshToken();
      await db.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
        [user.id, refresh.hash, refresh.expiresAt],
      );
      setRefreshCookie(req, res, refresh.raw);

      res.json({
        accessToken,
        refreshToken: refresh.raw,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          university: user.university,
          major: user.major,
          bio: user.bio,
          avatarUrl: user.avatar_url,
          status: user.status,
        },
      });
    }),
  );

  router.post(
    '/auth/logout',
    asyncHandler(async (req, res) => {
      const raw =
        (req.cookies?.reskill_refresh_token as string | undefined) ||
        (req.body?.refreshToken as string | undefined);
      if (raw) {
        const tokenHash = hashToken(raw);
        await db.query(`UPDATE refresh_tokens SET revoked = TRUE WHERE token_hash = $1`, [tokenHash]);
      }
      res.clearCookie('reskill_refresh_token', { path: '/api/v1/auth' });
      res.json({ loggedOut: true });
    }),
  );

  router.get(
    '/auth/me',
    authenticate,
    asyncHandler(async (req, res) => {
      const user = await queryOne<{
        id: number;
        name: string;
        email: string;
        role: UserRole;
        university: string;
        major: string;
        bio: string;
        avatar_url: string;
        status: string;
        created_at: string;
      }>(
        db,
        `SELECT id, name, email, role, university, major, bio, avatar_url, status, created_at
         FROM users WHERE id = $1`,
        [req.user!.sub],
      );
      if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
      res.json({
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          university: user.university,
          major: user.major,
          bio: user.bio,
          avatarUrl: user.avatar_url,
          status: user.status,
          createdAt: user.created_at,
        },
      });
    }),
  );

  // ── Skills Catalog ───────────────────────────────────────────────────────
  router.get(
    '/skills',
    asyncHandler(async (_req, res) => {
      const skills = await query(
        db,
        `SELECT s.id, s.name, s.description, c.id AS "categoryId", c.name AS "categoryName", c.slug AS "categorySlug"
         FROM skills s
         JOIN skill_categories c ON c.id = s.category_id
         ORDER BY c.name, s.name`,
      );
      const categories = await query(
        db,
        'SELECT id, name, slug, description FROM skill_categories ORDER BY name',
      );
      res.json({ skills, categories });
    }),
  );

  router.post(
    '/skills',
    authenticate,
    requireRole('ADMIN', 'MODERATOR'),
    asyncHandler(async (req, res) => {
      const schema = z.object({
        name: z.string().min(2).max(80),
        description: z.string().max(400).optional().default(''),
        categoryId: z.number().int().positive(),
      });
      const data = parseBody(schema, req.body);
      const skill = await queryOne(
        db,
        `INSERT INTO skills (category_id, name, description)
         VALUES ($1, $2, $3)
         RETURNING id, category_id AS "categoryId", name, description`,
        [data.categoryId, sanitizeText(data.name), sanitizeText(data.description)],
      );
      res.status(201).json({ skill });
    }),
  );

  router.get(
    '/skills/my',
    authenticate,
    asyncHandler(async (req, res) => {
      const rows = await query(
        db,
        `SELECT us.id, us.id AS "userSkillId", us.skill_id AS "skillId", s.name AS "skillName",
                us.type, us.proficiency, us.notes, us.verified,
                c.name AS "categoryName", c.slug AS "categorySlug"
         FROM user_skills us
         JOIN skills s ON s.id = us.skill_id
         JOIN skill_categories c ON c.id = s.category_id
         WHERE us.user_id = $1
         ORDER BY us.type, s.name`,
        [req.user!.sub],
      );
      res.json({ skills: rows });
    }),
  );

  router.post(
    '/skills/my',
    authenticate,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        skillId: z.number().int().positive(),
        type: z.enum(['OFFER', 'WANT']),
        proficiency: z.enum(['BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT']).default('INTERMEDIATE'),
        notes: z.string().max(300).optional().default(''),
      });
      const data = parseBody(schema, req.body);
      const row = await queryOne(
        db,
        `INSERT INTO user_skills (user_id, skill_id, type, proficiency, notes)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, skill_id, type) DO UPDATE
           SET proficiency = EXCLUDED.proficiency, notes = EXCLUDED.notes
         RETURNING id, skill_id AS "skillId", type, proficiency, notes, verified`,
        [req.user!.sub, data.skillId, data.type, data.proficiency, sanitizeText(data.notes)],
      );
      res.status(201).json({ skill: row });
    }),
  );

  router.delete(
    '/skills/my/:userSkillId',
    authenticate,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.userSkillId);
      const result = await db.query(
        `DELETE FROM user_skills WHERE id = $1 AND user_id = $2`,
        [id, req.user!.sub],
      );
      if (result.rowCount === 0) {
        throw new AppError(404, 'NOT_FOUND', 'Skill entry not found');
      }
      res.json({ deleted: true });
    }),
  );

  // ── Matches ──────────────────────────────────────────────────────────────
  router.get(
    '/matches',
    authenticate,
    asyncHandler(async (req, res) => {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 12));
      const result = await findStudentMatches(db, {
        currentUserId: req.user!.sub,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        matchType:
          typeof req.query.matchType === 'string'
            ? (req.query.matchType as 'all' | 'reciprocal' | 'teaching' | 'learning')
            : 'all',
        proficiency: typeof req.query.proficiency === 'string' ? req.query.proficiency : undefined,
        page,
        limit,
      });
      res.json(result);
    }),
  );

  // ── Exchanges ────────────────────────────────────────────────────────────
  router.get(
    '/exchanges',
    authenticate,
    asyncHandler(async (req, res) => {
      const status = String(req.query.status || 'ALL').toUpperCase();
      const allowedStatuses = ['ALL', 'PENDING', 'ACCEPTED', 'DECLINED', 'COMPLETED', 'CANCELLED'];
      if (!allowedStatuses.includes(status)) {
        throw new AppError(400, 'VALIDATION_ERROR', `status must be one of ${allowedStatuses.join(', ')}`);
      }
      const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
      const limit = Math.min(50, Math.max(1, Math.floor(Number(req.query.limit)) || 10));
      const countRow = await queryOne<{ cnt: string }>(
        db,
        `SELECT COUNT(*)::text AS cnt FROM exchange_requests er
         WHERE (er.requester_id = $1 OR er.recipient_id = $1) AND ($2 = 'ALL' OR er.status = $2)`,
        [req.user!.sub, status],
      );
      const total = Number(countRow?.cnt ?? 0);
      const pageRows = await query<{ id: number }>(
        db,
        `SELECT er.id, er.status, er.message, er.proposed_schedule, er.created_at, er.updated_at,
                er.requester_id, er.recipient_id, er.offered_skill_id, er.requested_skill_id,
                req.name AS "requesterName", req.university AS "requesterUniversity",
                req.avatar_url AS "requesterAvatar",
                rec.name AS "recipientName", rec.university AS "recipientUniversity",
                rec.avatar_url AS "recipientAvatar",
                os.name AS "offeredSkillName", rs.name AS "requestedSkillName"
         FROM exchange_requests er
         JOIN users req ON req.id = er.requester_id
         JOIN users rec ON rec.id = er.recipient_id
         JOIN skills os ON os.id = er.offered_skill_id
         JOIN skills rs ON rs.id = er.requested_skill_id
         WHERE (er.requester_id = $1 OR er.recipient_id = $1)
           AND ($2 = 'ALL' OR er.status = $2)
         ORDER BY er.updated_at DESC, er.id DESC
         LIMIT $3 OFFSET $4`,
        [req.user!.sub, status, limit, (page - 1) * limit],
      );
      const ids = pageRows.map((r) => r.id);
      const sessions = await query<{ exchangeId: number }>(
        db,
        `SELECT id, exchange_id AS "exchangeId",
                to_char(scheduled_at, 'YYYY-MM-DD HH24:MI') AS "scheduledAt",
                duration_minutes AS "durationMinutes", meeting_notes AS "meetingNotes",
                status, created_at AS "createdAt"
         FROM sessions WHERE exchange_id = ANY($1::int[]) ORDER BY scheduled_at`,
        [ids],
      );
      const reviews = await query<{ exchangeId: number }>(
        db,
        `SELECT id, exchange_id AS "exchangeId", reviewer_id AS "reviewerId",
                reviewee_id AS "revieweeId", rating, comment, created_at AS "createdAt"
         FROM reviews WHERE exchange_id = ANY($1::int[]) ORDER BY id`,
        [ids],
      );
      const items = pageRows.map((r) => ({
        ...r,
        sessions: sessions.filter((x) => x.exchangeId === r.id),
        reviews: reviews.filter((x) => x.exchangeId === r.id),
      }));
      res.json({
        items,
        exchanges: items,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      });
    }),
  );

  router.post(
    '/exchanges',
    authenticate,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        recipientId: z.number().int().positive(),
        offeredSkillId: z.number().int().positive(),
        requestedSkillId: z.number().int().positive(),
        proposedSchedule: z.string().max(200).optional().default(''),
        message: z.string().max(800).optional().default(''),
      });
      const data = parseBody(schema, req.body);
      if (data.recipientId === req.user!.sub) {
        throw new AppError(400, 'INVALID_RECIPIENT', 'Cannot create an exchange with yourself');
      }

      const recipient = await queryOne<{ id: number }>(
        db,
        `SELECT id FROM users WHERE id = $1 AND role = 'STUDENT' AND status = 'ACTIVE'`,
        [data.recipientId],
      );
      if (!recipient) throw new AppError(404, 'RECIPIENT_NOT_FOUND', 'Recipient student not found or not active');
      const skillCheck = await queryOne<{ cnt: string }>(
        db,
        `SELECT COUNT(*)::text AS cnt FROM skills WHERE id = ANY($1::int[])`,
        [[data.offeredSkillId, data.requestedSkillId]],
      );
      const expectedSkills = new Set([data.offeredSkillId, data.requestedSkillId]).size;
      if (Number(skillCheck?.cnt ?? 0) !== expectedSkills) {
        throw new AppError(404, 'SKILL_NOT_FOUND', 'One or more skills do not exist');
      }
      const duplicate = await queryOne(
        db,
        `SELECT id FROM exchange_requests
         WHERE status = 'PENDING' AND requester_id = $1 AND recipient_id = $2
           AND offered_skill_id = $3 AND requested_skill_id = $4`,
        [req.user!.sub, data.recipientId, data.offeredSkillId, data.requestedSkillId],
      );
      if (duplicate) {
        throw new AppError(409, 'DUPLICATE_REQUEST', 'You already have a pending request for this exchange');
      }

      const row = await queryOne(
        db,
        `INSERT INTO exchange_requests
           (requester_id, recipient_id, offered_skill_id, requested_skill_id, proposed_schedule, message)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, status, created_at AS "createdAt"`,
        [
          req.user!.sub,
          data.recipientId,
          data.offeredSkillId,
          data.requestedSkillId,
          sanitizeText(data.proposedSchedule),
          sanitizeText(data.message),
        ],
      );

      await db.query(
        `INSERT INTO notifications (user_id, title, body, type)
         VALUES ($1, 'New Exchange Request', $2, 'EXCHANGE')`,
        [data.recipientId, `${req.user!.name} proposed a skill exchange with you.`],
      );
      realtimeHub.sendToUser(data.recipientId, {
        type: 'exchange:created',
        exchangeId: row?.id,
      });

      res.status(201).json({ exchange: row });
    }),
  );

  router.patch(
    '/exchanges/:id/status',
    authenticate,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const schema = z.object({
        status: z.enum(['ACCEPTED', 'DECLINED', 'COMPLETED', 'CANCELLED']),
      });
      const data = parseBody(schema, req.body);

      const exchange = await queryOne<{
        id: number;
        requester_id: number;
        recipient_id: number;
        status: string;
      }>(db, 'SELECT id, requester_id, recipient_id, status FROM exchange_requests WHERE id = $1', [id]);

      if (!exchange) throw new AppError(404, 'NOT_FOUND', 'Exchange not found');
      if (exchange.requester_id !== req.user!.sub && exchange.recipient_id !== req.user!.sub) {
        throw new AppError(403, 'FORBIDDEN', 'Not a participant of this exchange');
      }

      // Server-side state machine (the UI hides buttons, but the API must enforce the rules itself)
      const isRecipient = exchange.recipient_id === req.user!.sub;
      const isRequester = exchange.requester_id === req.user!.sub;
      const from = exchange.status;
      const to = data.status;
      const allowed =
        (from === 'PENDING' && (to === 'ACCEPTED' || to === 'DECLINED') && isRecipient) ||
        (from === 'PENDING' && to === 'CANCELLED' && isRequester) ||
        (from === 'ACCEPTED' && (to === 'COMPLETED' || to === 'CANCELLED'));
      if (!allowed) {
        throw new AppError(
          409,
          'INVALID_STATUS_TRANSITION',
          `Cannot change an exchange from ${from} to ${to} as this user`,
        );
      }

      const updated = await queryOne(
        db,
        `UPDATE exchange_requests SET status = $1, updated_at = NOW()
         WHERE id = $2 AND status = $3
         RETURNING id, status, updated_at AS "updatedAt"`,
        [to, id, from],
      );
      if (!updated) throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'Exchange status changed, please reload');

      const otherId =
        exchange.requester_id === req.user!.sub ? exchange.recipient_id : exchange.requester_id;
      await db.query(
        `INSERT INTO notifications (user_id, title, body, type)
         VALUES ($1, 'Exchange Status Updated', $2, 'EXCHANGE')`,
        [otherId, `Exchange #${id} is now ${data.status}.`],
      );
      realtimeHub.sendToUser(otherId, { type: 'exchange:updated', exchangeId: id, status: data.status });

      res.json({ exchange: updated });
    }),
  );

  router.post(
    '/exchanges/:id/sessions',
    authenticate,
    asyncHandler(async (req, res) => {
      const exchangeId = parseId(req.params.id);
      const schema = z.object({
        scheduledAt: z
          .string()
          .min(5)
          .refine((v) => !Number.isNaN(Date.parse(v)), 'scheduledAt must be a valid date/time'),
        durationMinutes: z.number().int().min(15).max(240).default(60),
        meetingNotes: z.string().max(500).optional().default(''),
      });
      const data = parseBody(schema, req.body);

      const exchange = await queryOne<{ requester_id: number; recipient_id: number; status: string }>(
        db,
        'SELECT requester_id, recipient_id, status FROM exchange_requests WHERE id = $1',
        [exchangeId],
      );
      if (!exchange) throw new AppError(404, 'NOT_FOUND', 'Exchange not found');
      if (exchange.requester_id !== req.user!.sub && exchange.recipient_id !== req.user!.sub) {
        throw new AppError(403, 'FORBIDDEN', 'Not a participant');
      }
      if (exchange.status !== 'ACCEPTED') {
        throw new AppError(409, 'EXCHANGE_NOT_ACCEPTED', 'Sessions can only be scheduled for accepted exchanges');
      }

      const session = await queryOne(
        db,
        `INSERT INTO sessions (exchange_id, scheduled_at, duration_minutes, meeting_notes)
         VALUES ($1, $2, $3, $4)
         RETURNING id, exchange_id AS "exchangeId", scheduled_at AS "scheduledAt",
                   duration_minutes AS "durationMinutes", meeting_notes AS "meetingNotes", status`,
        [exchangeId, data.scheduledAt, data.durationMinutes, sanitizeText(data.meetingNotes)],
      );
      const otherId =
        exchange.requester_id === req.user!.sub ? exchange.recipient_id : exchange.requester_id;
      realtimeHub.sendToUser(otherId, { type: 'session:scheduled', exchangeId });
      res.status(201).json({ session });
    }),
  );

  router.post(
    '/exchanges/:id/reviews',
    authenticate,
    asyncHandler(async (req, res) => {
      const exchangeId = parseId(req.params.id);
      const schema = z.object({
        rating: z.number().int().min(1).max(5),
        comment: z.string().max(600).optional().default(''),
        revieweeId: z.number().int().positive().optional(),
      });
      const data = parseBody(schema, req.body);

      const exchange = await queryOne<{ requester_id: number; recipient_id: number; status: string }>(
        db,
        'SELECT requester_id, recipient_id, status FROM exchange_requests WHERE id = $1',
        [exchangeId],
      );
      if (!exchange) throw new AppError(404, 'NOT_FOUND', 'Exchange not found');
      if (exchange.requester_id !== req.user!.sub && exchange.recipient_id !== req.user!.sub) {
        throw new AppError(403, 'FORBIDDEN', 'Not a participant');
      }

      if (exchange.status !== 'COMPLETED') {
        throw new AppError(409, 'EXCHANGE_NOT_COMPLETED', 'Reviews can only be left on completed exchanges');
      }
      const alreadyReviewed = await queryOne(
        db,
        'SELECT id FROM reviews WHERE exchange_id = $1 AND reviewer_id = $2',
        [exchangeId, req.user!.sub],
      );
      if (alreadyReviewed) throw new AppError(409, 'ALREADY_REVIEWED', 'You already reviewed this exchange');

      const review = await queryOne(
        db,
        `INSERT INTO reviews (exchange_id, reviewer_id, reviewee_id, rating, comment)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, rating, comment, created_at AS "createdAt"`,
        [
          exchangeId,
          req.user!.sub,
          exchange.requester_id === req.user!.sub ? exchange.recipient_id : exchange.requester_id,
          data.rating,
          sanitizeText(data.comment),
        ],
      );
      res.status(201).json({ review });
    }),
  );

  // ── Messages (REST + used by WebSocket) ──────────────────────────────────
  router.get(
    '/messages/:exchangeId',
    authenticate,
    asyncHandler(async (req, res) => {
      const exchangeId = parseId(req.params.exchangeId);
      const exchange = await queryOne<{ requester_id: number; recipient_id: number }>(
        db,
        'SELECT requester_id, recipient_id FROM exchange_requests WHERE id = $1',
        [exchangeId],
      );
      if (!exchange) throw new AppError(404, 'NOT_FOUND', 'Exchange not found');
      if (exchange.requester_id !== req.user!.sub && exchange.recipient_id !== req.user!.sub) {
        throw new AppError(403, 'FORBIDDEN', 'Not a participant');
      }

      const messages = await query(
        db,
        `SELECT m.id, m.exchange_id AS "exchangeId", m.sender_id AS "senderId",
                u.name AS "senderName", m.body, m.created_at AS "createdAt"
         FROM messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.exchange_id = $1
         ORDER BY m.created_at ASC`,
        [exchangeId],
      );
      res.json({ messages });
    }),
  );

  router.post(
    '/messages/:exchangeId',
    authenticate,
    asyncHandler(async (req, res) => {
      const exchangeId = parseId(req.params.exchangeId);
      const schema = z.object({ body: z.string().min(1).max(2000) });
      const data = parseBody(schema, req.body);

      const exchange = await queryOne<{ requester_id: number; recipient_id: number }>(
        db,
        'SELECT requester_id, recipient_id FROM exchange_requests WHERE id = $1',
        [exchangeId],
      );
      if (!exchange) throw new AppError(404, 'NOT_FOUND', 'Exchange not found');
      if (exchange.requester_id !== req.user!.sub && exchange.recipient_id !== req.user!.sub) {
        throw new AppError(403, 'FORBIDDEN', 'Not a participant');
      }

      const cleanBody = sanitizeText(data.body);
      const message = await queryOne(
        db,
        `INSERT INTO messages (exchange_id, sender_id, body)
         VALUES ($1, $2, $3)
         RETURNING id, exchange_id AS "exchangeId", sender_id AS "senderId", body, created_at AS "createdAt"`,
        [exchangeId, req.user!.sub, cleanBody],
      );

      const otherId =
        exchange.requester_id === req.user!.sub ? exchange.recipient_id : exchange.requester_id;
      realtimeHub.sendToUser(otherId, {
        type: 'message:created',
        exchangeId,
        message: { ...message, senderName: req.user!.name },
      });
      await db.query(
        `INSERT INTO notifications (user_id, title, body, type)
         VALUES ($1, 'New Message', $2, 'MESSAGE')`,
        [otherId, `${req.user!.name}: ${cleanBody.slice(0, 80)}`],
      );

      res.status(201).json({ message });
    }),
  );

  // ── Portfolio Uploads ────────────────────────────────────────────────────
  router.get(
    '/uploads/my',
    authenticate,
    asyncHandler(async (req, res) => {
      const rows = await query(
        db,
        `SELECT pu.id, pu.skill_id AS "skillId", s.name AS "skillName",
                pu.original_name AS "originalName", pu.mime_type AS "mimeType",
                pu.size_bytes AS "sizeBytes", pu.created_at AS "createdAt"
         FROM portfolio_uploads pu JOIN skills s ON s.id = pu.skill_id
         WHERE pu.user_id = $1 ORDER BY pu.id DESC`,
        [req.user!.sub],
      );
      res.json({ uploads: rows });
    }),
  );

  router.post(
    '/uploads/portfolio',
    authenticate,
    upload.single('file'),
    asyncHandler(async (req, res) => {
      if (!req.file) throw new AppError(400, 'NO_FILE', 'File is required');
      const skillId = Number(req.body.skillId);
      if (!Number.isInteger(skillId) || skillId <= 0) {
        throw new AppError(400, 'VALIDATION_ERROR', 'skillId is required');
      }
      const skillExists = await queryOne(db, 'SELECT id FROM skills WHERE id = $1', [skillId]);
      if (!skillExists) throw new AppError(404, 'SKILL_NOT_FOUND', 'Skill does not exist');
      const storedName = crypto.randomBytes(16).toString('hex');

      const row = await queryOne(
        db,
        `INSERT INTO portfolio_uploads (user_id, skill_id, original_name, stored_name, mime_type, size_bytes, file_data)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, skill_id AS "skillId", original_name AS "originalName",
                   mime_type AS "mimeType", size_bytes AS "sizeBytes", created_at AS "createdAt"`,
        [
          req.user!.sub,
          skillId,
          sanitizeText(req.file.originalname),
          storedName,
          req.file.mimetype,
          req.file.size,
          req.file.buffer,
        ],
      );
      res.status(201).json({ upload: row });
    }),
  );

  router.get(
    '/uploads/portfolio/:id/file',
    authenticate,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const row = await queryOne<{
        user_id: number;
        original_name: string;
        mime_type: string;
        file_data: Buffer | null;
      }>(db, 'SELECT user_id, original_name, mime_type, file_data FROM portfolio_uploads WHERE id = $1', [id]);

      if (!row) throw new AppError(404, 'NOT_FOUND', 'Upload not found');
      // Only owner or staff can download
      if (
        row.user_id !== req.user!.sub &&
        req.user!.role !== 'ADMIN' &&
        req.user!.role !== 'MODERATOR'
      ) {
        throw new AppError(403, 'FORBIDDEN', 'Not allowed to access this file');
      }
      if (!row.file_data) throw new AppError(404, 'FILE_MISSING', 'File content not found');

      const inlineTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
      const disposition = inlineTypes.has(row.mime_type) ? 'inline' : 'attachment';
      // RFC 5987 encoding so non-ASCII (e.g. Arabic) file names never crash the response
      const asciiName = row.original_name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
      res.setHeader('Content-Type', row.mime_type);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(row.original_name)}`,
      );
      res.send(row.file_data);
    }),
  );

  // ── Moderation ───────────────────────────────────────────────────────────
  router.post(
    '/moderation/reports',
    authenticate,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        reportedUserId: z.number().int().positive(),
        exchangeId: z.number().int().positive().optional().nullable(),
        reason: z.string().min(3).max(200),
        details: z.string().max(1000).optional().default(''),
      });
      const data = parseBody(schema, req.body);
      if (data.reportedUserId === req.user!.sub) {
        throw new AppError(400, 'INVALID_REPORT', 'You cannot report yourself');
      }
      const reported = await queryOne(db, 'SELECT id FROM users WHERE id = $1', [data.reportedUserId]);
      if (!reported) throw new AppError(404, 'USER_NOT_FOUND', 'Reported user not found');
      const report = await queryOne(
        db,
        `INSERT INTO moderation_reports (reporter_id, reported_user_id, exchange_id, reason, details)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, status, created_at AS "createdAt"`,
        [
          req.user!.sub,
          data.reportedUserId,
          data.exchangeId ?? null,
          sanitizeText(data.reason),
          sanitizeText(data.details),
        ],
      );
      res.status(201).json({ report });
    }),
  );

  router.get(
    '/moderation/reports',
    authenticate,
    requireRole('MODERATOR', 'ADMIN'),
    asyncHandler(async (req, res) => {
      const status = String(req.query.status || 'ALL').toUpperCase();
      const allowedReportStatuses = ['ALL', 'OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED'];
      if (!allowedReportStatuses.includes(status)) {
        throw new AppError(400, 'VALIDATION_ERROR', `status must be one of ${allowedReportStatuses.join(', ')}`);
      }
      const rPage = Math.max(1, Math.floor(Number(req.query.page)) || 1);
      const rLimit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit)) || 50));
      const reportCount = await queryOne<{ cnt: string }>(
        db,
        `SELECT COUNT(*)::text AS cnt FROM moderation_reports WHERE ($1 = 'ALL' OR status = $1)`,
        [status],
      );
      const reports = await query(
        db,
        `SELECT mr.id, mr.reporter_id, mr.reported_user_id, mr.exchange_id, mr.reason, mr.details,
                mr.status, mr.moderator_id, mr.resolution_notes, mr.created_at, mr.resolved_at,
                reporter.name AS "reporterName", reporter.email AS "reporterEmail",
                reported.name AS "reportedUserName", reported.email AS "reportedUserEmail",
                reported.status AS "reportedUserStatus", moderator.name AS "moderatorName"
         FROM moderation_reports mr
         JOIN users reporter ON reporter.id = mr.reporter_id
         JOIN users reported ON reported.id = mr.reported_user_id
         LEFT JOIN users moderator ON moderator.id = mr.moderator_id
         WHERE ($1 = 'ALL' OR mr.status = $1)
         ORDER BY mr.created_at DESC, mr.id DESC
         LIMIT $2 OFFSET $3`,
        [status, rLimit, (rPage - 1) * rLimit],
      );
      const verifications = await query(
        db,
        `SELECT us.id AS "userSkillId", us.proficiency, us.notes, us.verified,
                us.created_at AS "createdAt", u.id AS "userId", u.name AS "userName",
                u.university, s.name AS "skillName"
         FROM user_skills us
         JOIN users u ON u.id = us.user_id
         JOIN skills s ON s.id = us.skill_id
         WHERE us.type = 'OFFER'
         ORDER BY us.verified, us.created_at DESC`,
      );
      const reportTotal = Number(reportCount?.cnt ?? 0);
      res.json({
        reports,
        verifications,
        pagination: {
          page: rPage,
          limit: rLimit,
          total: reportTotal,
          totalPages: Math.max(1, Math.ceil(reportTotal / rLimit)),
        },
      });
    }),
  );

  router.patch(
    '/moderation/reports/:id',
    authenticate,
    requireRole('MODERATOR', 'ADMIN'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const schema = z.object({
        status: z.enum(['OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED']),
        resolutionNotes: z.string().max(800).optional().default(''),
      });
      const data = parseBody(schema, req.body);
      const report = await queryOne(
        db,
        `UPDATE moderation_reports
         SET status = $1, resolution_notes = $2, moderator_id = $3,
             resolved_at = CASE WHEN $1 IN ('RESOLVED','DISMISSED') THEN NOW() ELSE resolved_at END
         WHERE id = $4
         RETURNING id, status, resolution_notes AS "resolutionNotes", resolved_at AS "resolvedAt"`,
        [data.status, sanitizeText(data.resolutionNotes), req.user!.sub, id],
      );
      if (!report) throw new AppError(404, 'NOT_FOUND', 'Report not found');
      res.json({ report });
    }),
  );

  router.patch(
    '/moderation/users/:id/status',
    authenticate,
    requireRole('MODERATOR', 'ADMIN'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const schema = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED', 'PENDING']) });
      const data = parseBody(schema, req.body);
      const user = await queryOne(
        db,
        `UPDATE users SET status = $1 WHERE id = $2 AND role = 'STUDENT'
         RETURNING id, name, email, status`,
        [data.status, id],
      );
      if (!user) throw new AppError(404, 'NOT_FOUND', 'Student not found');
      res.json({ user });
    }),
  );

  router.patch(
    '/moderation/user-skills/:id/verify',
    authenticate,
    requireRole('MODERATOR', 'ADMIN'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const schema = z.object({ verified: z.boolean() });
      const data = parseBody(schema, req.body);
      const skill = await queryOne(
        db,
        `UPDATE user_skills SET verified = $1 WHERE id = $2
         RETURNING id, verified`,
        [data.verified, id],
      );
      if (!skill) throw new AppError(404, 'NOT_FOUND', 'User skill not found');
      res.json({ skill });
    }),
  );

  // ── Admin Analytics & Jobs ───────────────────────────────────────────────
  router.get(
    '/admin/analytics',
    authenticate,
    requireRole('ADMIN'),
    asyncHandler(async (_req, res) => {
      const usersByRole = await query<{ role: string; count: string }>(
        db,
        `SELECT role, COUNT(*)::text AS count FROM users GROUP BY role`,
      );
      const exchangesByStatus = await query<{ status: string; count: string }>(
        db,
        `SELECT status, COUNT(*)::text AS count FROM exchange_requests GROUP BY status`,
      );
      const skillsPopularity = await query<{ name: string; count: string }>(
        db,
        `SELECT s.name, COUNT(us.id)::text AS count
         FROM skills s
         LEFT JOIN user_skills us ON us.skill_id = s.id
         GROUP BY s.id
         ORDER BY COUNT(us.id) DESC
         LIMIT 10`,
      );
      const reviewStats = await queryOne<{ count: string; avg: string | null }>(
        db,
        `SELECT COUNT(*)::text AS count, AVG(rating)::text AS avg FROM reviews`,
      );

      const totals = await queryOne<Record<string, string>>(
        db,
        `SELECT (SELECT COUNT(*) FROM users) AS "totalUsers",
                (SELECT COUNT(*) FROM users WHERE role = 'STUDENT' AND status = 'ACTIVE') AS "totalStudents",
                (SELECT COUNT(*) FROM exchange_requests) AS "totalExchanges",
                (SELECT COUNT(*) FROM exchange_requests WHERE status = 'COMPLETED') AS "completedExchanges",
                (SELECT COUNT(*) FROM exchange_requests WHERE status = 'ACCEPTED') AS "activeExchanges",
                (SELECT COUNT(*) FROM moderation_reports WHERE status IN ('OPEN', 'IN_REVIEW')) AS "openReports",
                (SELECT COALESCE(AVG(rating), 0) FROM reviews) AS "averageRating"`,
      );
      const skillsByCategory = await query<{ category: string; offered: string; wanted: string }>(
        db,
        `SELECT c.name AS category,
                COUNT(us.id) FILTER (WHERE us.type = 'OFFER') AS offered,
                COUNT(us.id) FILTER (WHERE us.type = 'WANT') AS wanted
         FROM skill_categories c
         LEFT JOIN skills s ON s.category_id = c.id
         LEFT JOIN user_skills us ON us.skill_id = s.id
         GROUP BY c.id ORDER BY c.name`,
      );
      const weekly = await query<{ date: string; exchanges: string }>(
        db,
        `SELECT to_char(created_at, 'YYYY-MM-DD') AS date, COUNT(*) AS exchanges
         FROM exchange_requests WHERE created_at >= NOW() - INTERVAL '7 days'
         GROUP BY 1 ORDER BY 1`,
      );

      res.json({
        totals: Object.fromEntries(Object.entries(totals ?? {}).map(([k, v]) => [k, Number(v)])),
        exchangesByStatus: exchangesByStatus.map((r) => ({ status: r.status, count: Number(r.count) })),
        skillsByCategory: skillsByCategory.map((r) => ({
          category: r.category,
          offered: Number(r.offered),
          wanted: Number(r.wanted),
        })),
        roleBreakdown: usersByRole.map((r) => ({ role: r.role, count: Number(r.count) })),
        weeklyActivity: weekly.map((r) => ({ date: r.date, exchanges: Number(r.exchanges) })),
        usersByRole: Object.fromEntries(usersByRole.map((r) => [r.role, Number(r.count)])),
        topSkills: skillsPopularity.map((s) => ({ name: s.name, count: Number(s.count) })),
        reviews: {
          count: Number(reviewStats?.count ?? 0),
          averageRating: reviewStats?.avg ? Number(Number(reviewStats.avg).toFixed(2)) : 0,
        },
      });
    }),
  );

  router.get(
    '/admin/users',
    authenticate,
    requireRole('ADMIN'),
    asyncHandler(async (req, res) => {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
      const offset = (page - 1) * limit;
      const users = await query(
        db,
        `SELECT id, name, email, role, university, major, status, created_at AS "createdAt"
         FROM users WHERE name ILIKE $3 OR email ILIKE $3
         ORDER BY id ASC LIMIT $1 OFFSET $2`,
        [limit, offset, `%${String(req.query.search || '')}%`],
      );
      const totalRow = await queryOne<{ cnt: string }>(
        db,
        'SELECT COUNT(*)::text AS cnt FROM users WHERE name ILIKE $1 OR email ILIKE $1',
        [`%${String(req.query.search || '')}%`],
      );
      res.json({
        users,
        items: users,
        pagination: {
          page,
          limit,
          total: Number(totalRow?.cnt ?? 0),
          totalPages: Math.max(1, Math.ceil(Number(totalRow?.cnt ?? 0) / limit)),
        },
      });
    }),
  );

  router.patch(
    '/admin/users/:id/role',
    authenticate,
    requireRole('ADMIN'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const schema = z.object({ role: z.enum(['STUDENT', 'MODERATOR', 'ADMIN']) });
      const data = parseBody(schema, req.body);
      if (id === req.user!.sub) {
        throw new AppError(400, 'CANNOT_CHANGE_OWN_ROLE', 'Admins cannot change their own role');
      }
      const user = await queryOne(
        db,
        `UPDATE users SET role = $1 WHERE id = $2
         RETURNING id, name, email, role`,
        [data.role, id],
      );
      if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
      res.json({ user });
    }),
  );

  router.get(
    '/admin/jobs',
    authenticate,
    requireRole('ADMIN'),
    asyncHandler(async (_req, res) => {
      const jobs = await query(
        db,
        `SELECT j.id, j.job_type, j.status, j.triggered_by, u.name AS "triggeredByName",
                j.result_summary, j.payload_json, j.created_at, j.completed_at
         FROM background_jobs j JOIN users u ON u.id = j.triggered_by
         ORDER BY j.id DESC LIMIT 50`,
      );
      res.json({ jobs });
    }),
  );

  router.post(
    '/admin/jobs/trigger',
    authenticate,
    requireRole('ADMIN'),
    asyncHandler(async (req, res) => {
      const schema = z.object({ jobType: z.enum(['ANALYTICS_EXPORT', 'MATCH_DIGEST']) });
      const data = parseBody(schema, req.body);
      const job = await enqueueAndRunJob(db, data.jobType, req.user!.sub, false);
      res.status(202).json({ job });
    }),
  );

  // ── Notifications ────────────────────────────────────────────────────────
  router.get(
    '/notifications',
    authenticate,
    asyncHandler(async (req, res) => {
      const notifications = await query(
        db,
        `SELECT id, title, body, type, is_read AS "isRead", created_at AS "createdAt"
         FROM notifications
         WHERE user_id = $1
         ORDER BY id DESC
         LIMIT 30`,
        [req.user!.sub],
      );
      res.json({
        notifications: notifications.map((n) => ({ ...n, isRead: Boolean(n.isRead) })),
      });
    }),
  );

  router.patch(
    '/notifications/read-all',
    authenticate,
    asyncHandler(async (req, res) => {
      await db.query(`UPDATE notifications SET is_read = TRUE WHERE user_id = $1`, [req.user!.sub]);
      res.json({ updated: true });
    }),
  );

  return router;
}
