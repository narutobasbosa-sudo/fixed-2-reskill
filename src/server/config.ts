import crypto from 'node:crypto';
import path from 'node:path';

const ephemeralJwtSecret = crypto.randomBytes(32).toString('hex');
const ephemeralRefreshSecret = crypto.randomBytes(32).toString('hex');

function resolvePort(): number {
  const idx = process.argv.indexOf('--port');
  if (idx !== -1 && process.argv[idx + 1]) {
    const parsed = Number(process.argv[idx + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return Number(process.env.PORT || 3000);
}

/**
 * Production-ready configuration.
 * - Prefer DATABASE_URL (Neon / Supabase / Railway / AWS RDS / local Postgres)
 * - Never commit real secrets; use environment variables in deployment.
 */
export const config = {
  port: resolvePort(),
  // `npm start` passes --production so it also works on Windows (no inline NODE_ENV=...)
  nodeEnv: process.argv.includes('--production') ? 'production' : process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || ephemeralJwtSecret,
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || ephemeralRefreshSecret,
  accessTokenTtl: '30m',
  refreshTokenTtlDays: 7,
  /** PostgreSQL connection string (required for production). Example:
   *  postgresql://user:pass@host:5432/reskill?sslmode=require
   */
  databaseUrl:
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    'postgresql://postgres:postgres@127.0.0.1:5432/reskill',
  uploadDir: process.env.UPLOAD_DIR || path.resolve(process.cwd(), 'uploads'),
  appUrl: process.env.APP_URL || 'http://localhost:3000',
  /** bcrypt cost factor — higher is more secure (10–12 recommended for Level-3) */
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS || 12),
};
