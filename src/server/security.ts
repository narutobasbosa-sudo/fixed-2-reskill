import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config.js';

export type UserRole = 'STUDENT' | 'MODERATOR' | 'ADMIN';

export interface AuthPayload {
  sub: number;
  email: string;
  role: UserRole;
  name: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

/** Parse a positive integer id from a URL param; invalid input is a 400, never a DB error. */
export function parseId(value: unknown, label = 'id'): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) {
    throw new AppError(400, 'INVALID_ID', `Invalid ${label}`);
  }
  return n;
}

/** Strip HTML / script content to mitigate stored XSS */
export function sanitizeText(input: string): string {
  return input
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/javascript:/gi, '')
    .replace(/on\w+\s*=/gi, '')
    .trim();
}

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, config.bcryptRounds);
}

export function verifyPassword(password: string, hash: string): boolean {
  return bcrypt.compareSync(password, hash);
}

export function signAccessToken(payload: AuthPayload): string {
  return jwt.sign(payload, config.jwtSecret, {
    expiresIn: config.accessTokenTtl as jwt.SignOptions['expiresIn'],
    algorithm: 'HS256',
  });
}

export function verifyAccessToken(token: string): AuthPayload {
  const decoded = jwt.verify(token, config.jwtSecret, {
    algorithms: ['HS256'],
  }) as unknown as AuthPayload;
  if (!decoded || typeof decoded.sub !== 'number') {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid access token');
  }
  return decoded;
}

export function generateRefreshToken(): { raw: string; hash: string; expiresAt: string } {
  const raw = crypto.randomBytes(48).toString('hex');
  const hash = hashToken(raw);
  const expires = new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000);
  return { raw, hash, expiresAt: expires.toISOString() };
}

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
    return;
  }

  const token = authHeader.slice(7).trim();
  try {
    req.user = verifyAccessToken(token);
    next();
  } catch {
    next(new AppError(401, 'TOKEN_EXPIRED', 'Access token is invalid or expired'));
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError(
          403,
          'FORBIDDEN',
          `Role ${req.user.role} does not have permission to perform this action`,
        ),
      );
      return;
    }
    next();
  };
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }

  const e = err as { name?: string; code?: unknown; status?: number; type?: string; message?: string } | null;

  if (e && e.name === 'MulterError') {
    res.status(400).json({ error: { code: 'UPLOAD_ERROR', message: e.message ?? 'Upload failed' } });
    return;
  }

  // Malformed JSON body / payload too large (thrown by express.json)
  if (e && e.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON' } });
    return;
  }
  if (e && e.type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' } });
    return;
  }

  // CORS rejection
  if (e && e.message === 'Origin not allowed by CORS policy') {
    res.status(403).json({ error: { code: 'CORS_FORBIDDEN', message: 'Origin not allowed' } });
    return;
  }

  // PostgreSQL constraint errors -> proper 4xx instead of a generic 500
  if (e && typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code)) {
    switch (e.code) {
      case '23505': // unique_violation
        res.status(409).json({ error: { code: 'CONFLICT', message: 'This record already exists' } });
        return;
      case '23503': // foreign_key_violation
        res.status(404).json({ error: { code: 'REFERENCE_NOT_FOUND', message: 'A referenced record does not exist' } });
        return;
      case '23514': // check_violation
      case '23502': // not_null_violation
      case '22P02': // invalid_text_representation
      case '22007': // invalid_datetime_format
      case '22008': // datetime_field_overflow
      case '22003': // numeric_value_out_of_range
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid value in request' } });
        return;
      default:
        break;
    }
  }

  // Never leak internal details in production
  console.error('[API Error]', err);
  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected server error occurred',
    },
  });
}
