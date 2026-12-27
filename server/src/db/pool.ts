import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createPool(databaseUrl: string): pg.Pool {
  const dbUrl = databaseUrl || process.env.DATABASE_URL || '';
  const isLocalDockerOrLoopback = /(localhost|127\.0\.0\.1|@postgres[:/])/i.test(dbUrl);
  const needsSsl =
    dbUrl.includes('render.com') ||
    dbUrl.includes('sslmode=') ||
    (process.env.NODE_ENV === 'production' && !isLocalDockerOrLoopback);

  return new Pool({
    connectionString: dbUrl,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

export async function runMigrations(pool: pg.Pool): Promise<void> {
  const candidates = [
    path.join(__dirname, 'schema.sql'),
    path.resolve(__dirname, '../../src/db/schema.sql'),
  ];
  const schemaPath = candidates.find((p) => fs.existsSync(p));
  if (!schemaPath) {
    throw new Error(`schema.sql not found. Checked: ${candidates.join(', ')}`);
  }
  const sql = fs.readFileSync(schemaPath, 'utf-8');
  const client = await pool.connect();
  try {
    // Advisory lock serializes cold-boot DDL across simultaneous multi-instance startups
    await client.query('SELECT pg_advisory_lock(98421055)');
    await client.query(sql);
  } finally {
    await client.query('SELECT pg_advisory_unlock(98421055)').catch(() => undefined);
    client.release();
  }
}
