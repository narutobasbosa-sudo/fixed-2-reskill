import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createApp } from './src/server/app.js';
import { config } from './src/server/config.js';
import { getDb, runMigrations } from './src/server/db.js';
import { seedDatabase } from './src/server/seed.js';
import { realtimeHub } from './src/server/ws.js';

async function bootstrap(): Promise<void> {
  const db = getDb();
  db.on('error', (err) => {
    console.warn('[pg] Idle client error:', err.message);
  });

  try {
    await runMigrations(db);
    await seedDatabase(db);
  } catch (err) {
    console.warn(
      '[server] PostgreSQL is not reachable at startup; continuing without DB initialization. Configure DATABASE_URL to connect PostgreSQL.',
      err instanceof Error ? err.message : err,
    );
  }

  const app = createApp(db);

  if (config.nodeEnv !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (!fs.existsSync(path.join(distDir, 'index.html'))) {
      throw new Error('dist/index.html not found. Run "npm run build" before "npm start".');
    }
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  realtimeHub.attach(httpServer);

  httpServer.listen(config.port, '0.0.0.0', () => {
    console.log(`ReSkill server listening on http://0.0.0.0:${config.port}`);
    console.log(`Database engine: PostgreSQL`);
    console.log(`Health check: http://0.0.0.0:${config.port}/api/health`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start ReSkill server:', err);
  process.exit(1);
});
