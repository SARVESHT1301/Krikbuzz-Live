import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import type pg from 'pg';
import { KrikbuzzAI } from './ai/gemini.js';
import { createAuthHooks } from './auth/jwt.js';
import type { AppConfig } from './config.js';
import { DemoMatchSimulator } from './cricket/simulator.js';
import { createPool, runMigrations } from './db/pool.js';
import { seedDatabase } from './db/seed.js';
import { RedisHub } from './redis/client.js';
import { registerAIRoutes } from './routes/ai.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerChatRoutes } from './routes/chat.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerMatchRoutes } from './routes/matches.js';
import { registerPredictionRoutes } from './routes/predictions.js';
import { WebSocketHub } from './ws/hub.js';

export interface AppInstance {
  app: FastifyInstance;
  pool: pg.Pool;
  redisHub: RedisHub;
  wsHub: WebSocketHub;
  ai: KrikbuzzAI;
  simulator: DemoMatchSimulator | null;
  start: () => Promise<string>;
  close: () => Promise<void>;
}

export async function buildApp(config: AppConfig): Promise<AppInstance> {
  const pool = createPool(config.databaseUrl);
  await runMigrations(pool);
  await seedDatabase(pool, config);

  const redisHub = await RedisHub.create(config.redisUrl, config.redisRequired);
  // Pre-subscribe demo room so cross-instance broadcasts work instantaneously
  await redisHub.ensureSubscribed('demo');

  const ai = new KrikbuzzAI(config.geminiApiKey, config.geminiModel);

  const app = Fastify({
    logger: false,
  });

  const allowedOrigins = config.corsOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (allowedOrigins.includes('*') || allowedOrigins.length === 0) {
        return cb(null, true);
      }
      if (
        allowedOrigins.includes(origin) ||
        origin === 'http://localhost:5173' ||
        origin === 'http://127.0.0.1:5173' ||
        /^https:\/\/[a-z0-9.-]+\.vercel\.app$/i.test(origin)
      ) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    credentials: true,
  });

  const { requireAuth, requireAdmin } = createAuthHooks(config.jwtSecret, pool);

  const simulator = config.demoSimulatorEnabled
    ? new DemoMatchSimulator(pool, redisHub, ai, {
        overBreakMs: config.overBreakMs,
        inningsBreakMs: config.inningsBreakMs,
        postMatchPauseMs: config.postMatchPauseMs,
      })
    : null;

  registerHealthRoutes(app);
  registerAuthRoutes(app, pool, config.jwtSecret, requireAuth);
  registerMatchRoutes(
    app,
    pool,
    redisHub,
    ai,
    requireAdmin,
    simulator ? () => simulator.getStatus() : undefined
  );
  registerPredictionRoutes(app, pool, requireAuth);
  registerChatRoutes(app, pool, redisHub, ai, requireAuth);
  registerAIRoutes(app, pool, ai);

  app.setErrorHandler((error: any, _request, reply) => {
    const statusCode = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    if (statusCode >= 500) {
      console.error('[Server Error]', error);
    }
    return reply.code(statusCode).send({
      error: statusCode >= 500 ? 'Internal server error' : error?.message ?? 'Request error',
    });
  });

  const wsHub = new WebSocketHub(app.server, pool, redisHub);

  async function start(): Promise<string> {
    const address = await app.listen({ port: config.port, host: config.host });
    simulator?.start();
    return address;
  }

  async function close(): Promise<void> {
    simulator?.stop();
    await wsHub.close();
    await app.close();
    await redisHub.close();
    await pool.end();
  }

  return { app, pool, redisHub, wsHub, ai, simulator, start, close };
}
