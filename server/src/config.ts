import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load server/.env first, then fill any missing or empty keys from repo root .env
const serverEnvPath = path.resolve(__dirname, '../.env');
const rootEnvPath = path.resolve(__dirname, '../../.env');

if (fs.existsSync(serverEnvPath)) {
  dotenv.config({ path: serverEnvPath });
}
if (fs.existsSync(rootEnvPath)) {
  const parsed = dotenv.parse(fs.readFileSync(rootEnvPath));
  for (const [k, v] of Object.entries(parsed)) {
    if (!process.env[k] || process.env[k]!.trim() === '') {
      process.env[k] = v;
    }
  }
}

export interface AppConfig {
  port: number;
  host: string;
  databaseUrl: string;
  redisUrl: string;
  redisRequired: boolean;
  jwtSecret: string;
  adminEmail: string;
  adminPassword: string;
  adminName: string;
  geminiApiKey: string;
  geminiModel: string;
  demoSimulatorEnabled: boolean;
  demoBallIntervalMs: number;
  overBreakMs: number;
  inningsBreakMs: number;
  postMatchPauseMs: number;
  corsOrigin: string;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: Number(process.env.PORT ?? 3000),
    host: process.env.HOST ?? '0.0.0.0',
    databaseUrl:
      process.env.DATABASE_URL ?? 'postgresql://krikbuzz:krikbuzz@localhost:5432/krikbuzz',
    redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
    redisRequired: (process.env.REDIS_REQUIRED ?? 'false') === 'true',
    jwtSecret: process.env.JWT_SECRET ?? 'krikbuzz-super-secret-jwt-key-change-in-prod',
    adminEmail: process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.live',
    adminPassword: process.env.ADMIN_PASSWORD ?? 'Admin@1234',
    adminName: process.env.ADMIN_NAME ?? 'Match Admin',
    geminiApiKey: process.env.GEMINI_API_KEY ?? '',
    geminiModel: process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
    demoSimulatorEnabled: (process.env.DEMO_SIMULATOR_ENABLED ?? 'true') !== 'false',
    demoBallIntervalMs: Number(process.env.DEMO_BALL_INTERVAL_MS ?? 2500),
    overBreakMs: Number(process.env.OVER_BREAK_MS ?? 9000),
    inningsBreakMs: Number(process.env.INNINGS_BREAK_MS ?? 12000),
    postMatchPauseMs: Number(process.env.POST_MATCH_PAUSE_MS ?? 10000),
    corsOrigin: process.env.CORS_ORIGIN ?? '*',
    ...overrides,
  };
}
