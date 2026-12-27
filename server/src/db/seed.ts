import bcrypt from 'bcryptjs';
import type pg from 'pg';
import type { AppConfig } from '../config.js';
import { AUSTRALIA_XI, INDIA_XI } from '../cricket/teams.js';

export async function seedDatabase(pool: pg.Pool, config: AppConfig): Promise<void> {
  // 1. Seed admin user
  const passwordHash = await bcrypt.hash(config.adminPassword, 10);
  await pool.query(
    `INSERT INTO users (email, password_hash, name, role)
     VALUES ($1, $2, $3, 'admin')
     ON CONFLICT (email) DO UPDATE
       SET role = 'admin',
           name = EXCLUDED.name,
           password_hash = EXCLUDED.password_hash`,
    [config.adminEmail.toLowerCase(), passwordHash, config.adminName]
  );

  // 2. Seed always-live demo match (id = 'demo')
  await pool.query(
    `INSERT INTO matches (
       id, title, format, team_a, team_b, team_a_short, team_b_short,
       max_overs, status, batting_team, bowling_team, current_innings,
       last_seq, total_runs, total_wickets, legal_balls,
       striker, non_striker, current_bowler, next_batter_index, bowler_index
     )
     VALUES (
       'demo', 'India XI vs Australia XI — Live T20', 'T20',
       $1, $2, $3, $4,
       20, 'live', $1, $2, 1,
       0, 0, 0, 0,
       $5, $6, $7, 2, 0
     )
     ON CONFLICT (id) DO NOTHING`,
    [
      INDIA_XI.name,
      AUSTRALIA_XI.name,
      INDIA_XI.shortName,
      AUSTRALIA_XI.shortName,
      INDIA_XI.batters[0],
      INDIA_XI.batters[1],
      AUSTRALIA_XI.bowlers[0],
    ]
  );
}
