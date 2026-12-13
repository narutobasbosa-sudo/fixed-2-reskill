import pg from 'pg';
import { config } from './config.js';
import { MockPgPool } from './mockDb.js';

const { Pool } = pg;

export interface DbInstance {
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
  end(): Promise<void>;
}

const CONNECTION_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ECONNRESET',
  'EHOSTUNREACH',
]);

function isConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string; errors?: unknown[] };
  if (e.code && CONNECTION_ERROR_CODES.has(e.code)) return true;
  if (Array.isArray(e.errors) && e.errors.some((sub) => isConnectionError(sub))) return true;
  if (typeof e.message === 'string') {
    const msg = e.message.toLowerCase();
    return (
      msg.includes('econnrefused') ||
      msg.includes('connection terminated') ||
      msg.includes('timeout expired') ||
      msg.includes('connect etimedout')
    );
  }
  return false;
}

class FallbackDb implements DbInstance {
  private pgPool: pg.Pool | null;
  private mockPool: MockPgPool | null = null;
  private hasQueriedRealDb = false;

  constructor(connectionString: string) {
    const isLocal =
      connectionString.includes('127.0.0.1') ||
      connectionString.includes('localhost') ||
      connectionString.includes('::1');

    this.pgPool = new Pool({
      connectionString,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 2_000,
    });
  }

  async query(text: string, params: unknown[] = []): Promise<{ rows: any[]; rowCount: number | null }> {
    if (this.mockPool) {
      return this.mockPool.query(text, params);
    }

    try {
      const res = await this.pgPool!.query(text, params);
      this.hasQueriedRealDb = true;
      return { rows: res.rows, rowCount: res.rowCount };
    } catch (err) {
      if (!this.hasQueriedRealDb && isConnectionError(err)) {
        console.warn('[AI Studio] PostgreSQL not connected — falling back to in-memory mock database');
        const deadPool = this.pgPool;
        this.pgPool = null;
        deadPool?.end().catch(() => {});
        this.mockPool = new MockPgPool();
        return this.mockPool.query(text, params);
      }
      throw err;
    }
  }

  async end(): Promise<void> {
    if (this.pgPool) {
      await this.pgPool.end();
      this.pgPool = null;
    }
    if (this.mockPool) {
      await this.mockPool.end();
      this.mockPool = null;
    }
  }
}

let sharedPool: DbInstance | null = null;

/**
 * Create a PostgreSQL connection pool (with automatic in-memory fallback when
 * no PostgreSQL server is available in the local preview environment).
 */
export function createDatabase(connectionString: string = config.databaseUrl): DbInstance {
  return new FallbackDb(connectionString);
}

export function getDb(): DbInstance {
  if (!sharedPool) {
    sharedPool = createDatabase(config.databaseUrl);
  }
  return sharedPool;
}

export function setDbForTesting(pool: DbInstance): void {
  sharedPool = pool;
}

/** Helper: run a parameterized query and return rows */
export async function query<T = pg.QueryResultRow>(
  db: DbInstance,
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await db.query(text, params);
  return result.rows as T[];
}

/** Helper: run a query and return the first row or null */
export async function queryOne<T = pg.QueryResultRow>(
  db: DbInstance,
  text: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(db, text, params);
  return rows[0] ?? null;
}

/** Helper: insert and return the inserted row (uses RETURNING *) */
export async function insertReturning<T = pg.QueryResultRow>(
  db: DbInstance,
  text: string,
  params: unknown[] = [],
): Promise<T> {
  const rows = await query<T>(db, text, params);
  if (!rows[0]) {
    throw new Error('Insert did not return a row');
  }
  return rows[0];
}

/**
 * Run all schema migrations (idempotent).
 * 13 interrelated entities with FKs, CHECKs, and strategic indexes.
 */
export async function runMigrations(db: DbInstance): Promise<void> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'STUDENT' CHECK (role IN ('STUDENT', 'MODERATOR', 'ADMIN')),
      university TEXT NOT NULL DEFAULT '',
      major TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'PENDING')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      revoked BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS skill_categories (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS skills (
      id SERIAL PRIMARY KEY,
      category_id INTEGER NOT NULL REFERENCES skill_categories(id) ON DELETE RESTRICT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS user_skills (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      skill_id INTEGER NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK (type IN ('OFFER', 'WANT')),
      proficiency TEXT NOT NULL DEFAULT 'INTERMEDIATE'
        CHECK (proficiency IN ('BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT')),
      notes TEXT NOT NULL DEFAULT '',
      verified BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, skill_id, type)
    );

    CREATE TABLE IF NOT EXISTS exchange_requests (
      id SERIAL PRIMARY KEY,
      requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      offered_skill_id INTEGER NOT NULL REFERENCES skills(id) ON DELETE RESTRICT,
      requested_skill_id INTEGER NOT NULL REFERENCES skills(id) ON DELETE RESTRICT,
      status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'COMPLETED', 'CANCELLED')),
      proposed_schedule TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id SERIAL PRIMARY KEY,
      exchange_id INTEGER NOT NULL REFERENCES exchange_requests(id) ON DELETE CASCADE,
      scheduled_at TIMESTAMPTZ NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 60
        CHECK (duration_minutes >= 15 AND duration_minutes <= 240),
      meeting_notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'SCHEDULED'
        CHECK (status IN ('SCHEDULED', 'COMPLETED', 'CANCELLED')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      exchange_id INTEGER NOT NULL REFERENCES exchange_requests(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id SERIAL PRIMARY KEY,
      exchange_id INTEGER NOT NULL REFERENCES exchange_requests(id) ON DELETE CASCADE,
      reviewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reviewee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
      comment TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (exchange_id, reviewer_id)
    );

    CREATE TABLE IF NOT EXISTS moderation_reports (
      id SERIAL PRIMARY KEY,
      reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reported_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      exchange_id INTEGER REFERENCES exchange_requests(id) ON DELETE SET NULL,
      reason TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'OPEN'
        CHECK (status IN ('OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED')),
      moderator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      resolution_notes TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      resolved_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS portfolio_uploads (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      skill_id INTEGER NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS background_jobs (
      id SERIAL PRIMARY KEY,
      job_type TEXT NOT NULL CHECK (job_type IN ('ANALYTICS_EXPORT', 'MATCH_DIGEST')),
      status TEXT NOT NULL DEFAULT 'QUEUED'
        CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED')),
      triggered_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      result_summary TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      completed_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'INFO'
        CHECK (type IN ('INFO', 'MATCH', 'EXCHANGE', 'MESSAGE', 'MODERATION')),
      is_read BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE portfolio_uploads ADD COLUMN IF NOT EXISTS file_data BYTEA;

    CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, status);
    CREATE INDEX IF NOT EXISTS idx_user_skills_user_type ON user_skills(user_id, type);
    CREATE INDEX IF NOT EXISTS idx_user_skills_skill_type ON user_skills(skill_id, type);
    CREATE INDEX IF NOT EXISTS idx_exchanges_participants ON exchange_requests(requester_id, recipient_id, status);
    CREATE INDEX IF NOT EXISTS idx_messages_exchange_created ON messages(exchange_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_reports_status ON moderation_reports(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);
    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_hash ON refresh_tokens(token_hash);
  `);
}

/** Initialize schema + return ready pool */
export async function initDatabase(connectionString?: string): Promise<DbInstance> {
  const pool = createDatabase(connectionString);
  await runMigrations(pool);
  return pool;
}
