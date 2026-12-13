import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import type { DbInstance } from './db.js';
import { queryOne } from './db.js';
import { createApiRouter } from './routes.js';
import { AppError, errorHandler } from './security.js';

/** Extra allowed browser origins, comma separated (e.g. a separate frontend domain). */
const extraOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

/**
 * Strict origin check (exact match on parsed origins — no substring tricks):
 *  1. same-origin (the Express server also serves the React build)
 *  2. APP_URL
 *  3. anything listed in CORS_ORIGINS
 *  4. http://localhost / 127.0.0.1 — development only
 */
function isAllowedOrigin(
  origin: string,
  requestHost: string | undefined,
  forwardedHost?: string | string[],
): boolean {
  try {
    const url = new URL(origin);
    if (requestHost && url.host === requestHost) return true;
    const fwd = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost;
    if (fwd && fwd.split(',').some((h) => h.trim() === url.host)) return true;
    if (origin === new URL(config.appUrl).origin) return true;
    if (extraOrigins.includes(url.origin)) return true;
    if (config.nodeEnv !== 'production' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
      return true;
    }
  } catch {
    // malformed Origin header -> not allowed
  }
  return false;
}

export function createApp(db: DbInstance, options?: { enableRateLimit?: boolean }): Express {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      // Only relax framing outside production (AI Studio / dev previews)
      frameguard: config.nodeEnv === 'production' ? { action: 'sameorigin' } : false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: config.nodeEnv === 'production' ? { policy: 'same-origin' } : false,
      crossOriginResourcePolicy: config.nodeEnv === 'production' ? { policy: 'same-origin' } : false,
    }),
  );

  app.use((req: Request, res: Response, next: NextFunction) => {
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true); // curl, server-to-server, same-origin GETs
          return;
        }
        if (isAllowedOrigin(origin, req.headers.host, req.headers['x-forwarded-host'])) {
          callback(null, true);
        } else {
          callback(new Error('Origin not allowed by CORS policy'));
        }
      },
      credentials: true,
    })(req, res, next);
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  if (options?.enableRateLimit !== false) {
    const authLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 40,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many authentication attempts, please try again shortly.',
        },
      },
    });
    app.use('/api/v1/auth', authLimiter);

    const apiLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 200,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down.' } },
    });
    app.use('/api/v1', apiLimiter);
  }

  // Top-level health endpoint per DevOps spec (/api/health)
  app.get('/api/health', async (_req, res) => {
    try {
      const row = await queryOne<{ ok: number }>(db, 'SELECT 1 AS ok');
      res.json({
        status: 'ok',
        service: 'reskill-api',
        database: row?.ok === 1 ? 'connected' : 'error',
        engine: 'postgresql',
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        status: 'degraded',
        service: 'reskill-api',
        database: 'error',
        engine: 'postgresql',
        timestamp: new Date().toISOString(),
      });
    }
  });

  // ── API documentation (Swagger UI reads the OpenAPI contract) ────────────
  const openApiPath = path.resolve(process.cwd(), 'docs', 'openapi.yaml');
  app.get('/api/openapi.yaml', (_req, res) => {
    if (!fs.existsSync(openApiPath)) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'OpenAPI file not found' } });
      return;
    }
    res.type('text/yaml').send(fs.readFileSync(openApiPath, 'utf8'));
  });
  app.get('/api/docs', (_req, res) => {
    res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"/><title>ReSkill API Docs</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui.css"/></head>
<body><div id="ui"></div>
<script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui-bundle.js"></script>
<script>window.ui = SwaggerUIBundle({ url: '/api/openapi.yaml', dom_id: '#ui' });</script>
</body></html>`);
  });

  app.use('/api/v1', createApiRouter(db));

  // Any other /api/* path is a JSON 404 (never the React index.html)
  app.use('/api', (_req, _res, next) => {
    next(new AppError(404, 'ROUTE_NOT_FOUND', 'API route not found'));
  });

  app.use(errorHandler);

  return app;
}
