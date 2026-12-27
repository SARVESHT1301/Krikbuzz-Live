import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { KrikbuzzAI } from '../ai/gemini.js';
import { commitDelivery, type DeliveryInput } from '../cricket/engine.js';
import type { BroadcastStatus } from '../cricket/simulator.js';
import { buildGroundedMatchStats, formatOversFromLegalBalls } from '../cricket/stats.js';
import { getSquad } from '../cricket/teams.js';
import type { RedisHub } from '../redis/client.js';
import { formatBallRow } from '../ws/hub.js';

export function formatMatchRow(
  row: Record<string, unknown>,
  latestBallOver?: number | null,
  broadcastStatus?: BroadcastStatus | null
) {
  const legalBalls = Number(row.legal_balls ?? 0);
  const runs = Number(row.total_runs ?? 0);
  const wickets = Number(row.total_wickets ?? 0);
  const overs = formatOversFromLegalBalls(legalBalls);
  const runRate = legalBalls > 0 ? Number(((runs / legalBalls) * 6).toFixed(2)) : 0;
  const currentOver =
    latestBallOver !== undefined && latestBallOver !== null
      ? Number(latestBallOver)
      : Math.floor(legalBalls / 6);

  return {
    id: String(row.id),
    title: String(row.title),
    format: String(row.format),
    teamA: String(row.team_a),
    teamB: String(row.team_b),
    teamAShort: String(row.team_a_short),
    teamBShort: String(row.team_b_short),
    maxOvers: Number(row.max_overs),
    status: String(row.status),
    phase: broadcastStatus?.phase ?? 'live_ball',
    statusMessage: broadcastStatus?.statusMessage ?? null,
    completedOver: broadcastStatus?.completedOver ?? null,
    nextOver: broadcastStatus?.nextOver ?? null,
    resumeInMs: broadcastStatus?.resumeInMs ?? null,
    battingTeam: String(row.batting_team),
    bowlingTeam: String(row.bowling_team),
    currentInnings: Number(row.current_innings),
    currentOver,
    lastSeq: Number(row.last_seq ?? 0),
    runs,
    wickets,
    overs,
    runRate,
    legalBalls,
    targetRuns:
      row.target_runs !== null && row.target_runs !== undefined ? Number(row.target_runs) : null,
    firstInningsRuns:
      row.first_innings_runs !== null && row.first_innings_runs !== undefined
        ? Number(row.first_innings_runs)
        : null,
    firstInningsWickets:
      row.first_innings_wickets !== null && row.first_innings_wickets !== undefined
        ? Number(row.first_innings_wickets)
        : null,
    firstInningsOvers: row.first_innings_overs ? String(row.first_innings_overs) : null,
    striker: String(row.striker),
    nonStriker: String(row.non_striker),
    currentBowler: String(row.current_bowler),
    resultText: row.result_text ? String(row.result_text) : null,
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : String(row.updated_at ?? new Date().toISOString()),
  };
}

interface CreateMatchBody {
  id?: string;
  title?: string;
  teamA?: string;
  teamB?: string;
  maxOvers?: number;
}

export function registerMatchRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  redisHub: RedisHub,
  ai: KrikbuzzAI,
  requireAdmin: (req: any, reply: any) => Promise<void>,
  getDemoStatus?: () => BroadcastStatus | null
): void {
  app.get('/api/matches', async () => {
    const result = await pool.query(
      `SELECT m.*,
              (SELECT MAX(b.over_num)
               FROM balls b
               WHERE b.match_id = m.id AND b.innings = m.current_innings) AS active_over
       FROM matches m
       ORDER BY (CASE WHEN m.id = 'demo' THEN 0 ELSE 1 END), m.created_at DESC`
    );

    const matches = result.rows.map((row) =>
      formatMatchRow(
        row,
        row.active_over !== null && row.active_over !== undefined
          ? Number(row.active_over)
          : null,
        String(row.id) === 'demo' ? getDemoStatus?.() ?? null : null
      )
    );
    return { matches };
  });

  app.post<{ Body: CreateMatchBody }>(
    '/api/matches',
    { preHandler: [requireAdmin] },
    async (request, reply) => {
      const id =
        request.body?.id?.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-') ||
        `match-${Date.now()}`;
      const teamA = request.body?.teamA?.trim() || 'India XI';
      const teamB = request.body?.teamB?.trim() || 'Australia XI';
      const title = request.body?.title?.trim() || `${teamA} vs ${teamB}`;
      const maxOvers = Math.max(1, Math.min(50, Math.floor(Number(request.body?.maxOvers ?? 20))));
      const squadA = getSquad(teamA);
      const squadB = getSquad(teamB);

      try {
        const res = await pool.query(
          `INSERT INTO matches (
             id, title, format, team_a, team_b, team_a_short, team_b_short,
             max_overs, status, batting_team, bowling_team, current_innings,
             last_seq, total_runs, total_wickets, legal_balls,
             striker, non_striker, current_bowler, next_batter_index, bowler_index
           )
           VALUES (
             $1, $2, 'T20', $3, $4, $5, $6,
             $7, 'live', $3, $4, 1,
             0, 0, 0, 0,
             $8, $9, $10, 2, 0
           )
           RETURNING *`,
          [
            id,
            title,
            teamA,
            teamB,
            squadA.shortName,
            squadB.shortName,
            maxOvers,
            squadA.batters[0],
            squadA.batters[1],
            squadB.bowlers[0],
          ]
        );
        return reply.code(201).send({ match: formatMatchRow(res.rows[0], null) });
      } catch (err: any) {
        if (err?.code === '23505') {
          return reply.code(409).send({ error: `Match '${id}' already exists` });
        }
        throw err;
      }
    }
  );

  app.get<{ Params: { id: string } }>('/api/matches/:id', async (request, reply) => {
    const { id } = request.params;
    const matchRes = await pool.query(
      `SELECT m.*,
              (SELECT MAX(b.over_num)
               FROM balls b
               WHERE b.match_id = m.id AND b.innings = m.current_innings) AS active_over
       FROM matches m
       WHERE m.id = $1`,
      [id]
    );
    if (matchRes.rows.length === 0) {
      return reply.code(404).send({ error: 'Match not found' });
    }
    const row = matchRes.rows[0];
    const summariesRes = await pool.query(
      `SELECT innings, highlights, created_at
       FROM innings_summaries
       WHERE match_id = $1
       ORDER BY innings ASC`,
      [id]
    );
    return {
      match: formatMatchRow(
        row,
        row.active_over !== null && row.active_over !== undefined
          ? Number(row.active_over)
          : null,
        String(row.id) === 'demo' ? getDemoStatus?.() ?? null : null
      ),
      summaries: summariesRes.rows.map((s) => ({
        innings: Number(s.innings),
        highlights: s.highlights,
        createdAt: s.created_at,
      })),
    };
  });

  app.get<{ Params: { id: string }; Querystring: { since?: string } }>(
    '/api/matches/:id/balls',
    async (request, reply) => {
      const { id } = request.params;
      const sinceRaw = request.query?.since;
      const since = Number.isFinite(Number(sinceRaw)) ? Math.max(0, Math.floor(Number(sinceRaw))) : 0;

      const matchExists = await pool.query(`SELECT 1 FROM matches WHERE id = $1`, [id]);
      if (matchExists.rows.length === 0) {
        return reply.code(404).send({ error: 'Match not found' });
      }

      const ballsRes = await pool.query(
        `SELECT * FROM balls
         WHERE match_id = $1 AND seq > $2
         ORDER BY seq ASC`,
        [id, since]
      );
      return { balls: ballsRes.rows.map(formatBallRow) };
    }
  );

  app.get<{ Params: { id: string } }>('/api/matches/:id/stats', async (request, reply) => {
    const stats = await buildGroundedMatchStats(pool, request.params.id);
    if (!stats) {
      return reply.code(404).send({ error: 'Match not found' });
    }
    return { stats };
  });

  app.post<{ Params: { id: string }; Body: DeliveryInput | undefined }>(
    '/api/matches/:id/simulate',
    { preHandler: [requireAdmin] },
    async (request, reply) => {
      const { id } = request.params;
      try {
        const result = await commitDelivery(
          pool,
          redisHub,
          ai,
          id,
          request.body ?? undefined
        );
        return reply.code(201).send({
          ball: result.ball,
          scoredPredictions: result.scoredPredictions,
          inningsEnded: result.inningsEnded,
          matchCompleted: result.matchCompleted,
        });
      } catch (err: any) {
        if (err?.statusCode === 404) {
          return reply.code(404).send({ error: err.message });
        }
        throw err;
      }
    }
  );
}
