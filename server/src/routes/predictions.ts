import type { FastifyInstance } from 'fastify';
import type pg from 'pg';

const VALID_BUCKETS = new Set(['0-5', '6-10', '11+']);

interface PredictionBody {
  innings?: number;
  over?: number;
  bucket?: string;
}

export function registerPredictionRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  requireAuth: (req: any, reply: any) => Promise<void>
): void {
  app.post<{ Params: { id: string }; Body: PredictionBody }>(
    '/api/matches/:id/predictions',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const matchId = request.params.id;
      const userId = request.user!.id;
      const innings = Number(request.body?.innings);
      const over = Number(request.body?.over);
      const bucket = String(request.body?.bucket ?? '').trim();

      if (!VALID_BUCKETS.has(bucket)) {
        return reply.code(400).send({
          error: 'Invalid bucket: must be one of "0-5", "6-10", or "11+"',
        });
      }

      if (!Number.isInteger(innings) || (innings !== 1 && innings !== 2)) {
        return reply.code(400).send({ error: 'Invalid innings: must be 1 or 2' });
      }

      if (!Number.isInteger(over) || over < 0 || over > 49) {
        return reply.code(400).send({ error: 'Invalid over: must be a non-negative integer' });
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const matchRes = await client.query(
          `SELECT id, current_innings, max_overs, status FROM matches WHERE id = $1 FOR SHARE`,
          [matchId]
        );
        if (matchRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'Match not found' });
        }
        const match = matchRes.rows[0];
        if (over >= Number(match.max_overs)) {
          await client.query('ROLLBACK');
          return reply.code(400).send({
            error: `Invalid over: must be less than max overs (${match.max_overs})`,
          });
        }

        // Over Locking Rule:
        // Determine match's current active over from the latest ball in `innings`.
        // Once the first delivery of `over` has been recorded, any prediction for
        // `over <= currentActiveOver` MUST be rejected with 409 Conflict.
        const latestBallRes = await client.query(
          `SELECT MAX(over_num) AS current_active_over
           FROM balls
           WHERE match_id = $1 AND innings = $2`,
          [matchId, innings]
        );
        const latestOverRaw = latestBallRes.rows[0]?.current_active_over;
        if (latestOverRaw !== null && latestOverRaw !== undefined) {
          const currentActiveOver = Number(latestOverRaw);
          if (over <= currentActiveOver) {
            await client.query('ROLLBACK');
            return reply.code(409).send({
              error: 'Over already started or completed',
            });
          }
        }

        // Insert prediction (UNIQUE constraint prevents duplicate per fan per over)
        const insertRes = await client.query(
          `INSERT INTO predictions (match_id, user_id, innings, over_num, bucket)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, match_id, user_id, innings, over_num, bucket, actual_runs, actual_bucket, points, scored_at, created_at`,
          [matchId, userId, innings, over, bucket]
        );
        await client.query('COMMIT');

        const row = insertRes.rows[0];
        return reply.code(201).send({
          prediction: {
            id: Number(row.id),
            matchId: String(row.match_id),
            userId: Number(row.user_id),
            innings: Number(row.innings),
            over: Number(row.over_num),
            bucket: String(row.bucket),
            actualRuns: row.actual_runs !== null ? Number(row.actual_runs) : null,
            actualBucket: row.actual_bucket ? String(row.actual_bucket) : null,
            points: row.points !== null ? Number(row.points) : null,
            scoredAt: row.scored_at ? new Date(row.scored_at).toISOString() : null,
            createdAt: new Date(row.created_at).toISOString(),
          },
        });
      } catch (err: any) {
        await client.query('ROLLBACK');
        if (err?.code === '23505') {
          return reply.code(409).send({
            error: 'Duplicate prediction: you already submitted a prediction for this over',
          });
        }
        throw err;
      } finally {
        client.release();
      }
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/predictions/me',
    { preHandler: [requireAuth] },
    async (request) => {
      const result = await pool.query(
        `SELECT id, match_id, user_id, innings, over_num, bucket, actual_runs, actual_bucket, points, scored_at, created_at
         FROM predictions
         WHERE match_id = $1 AND user_id = $2
         ORDER BY innings DESC, over_num DESC`,
        [request.params.id, request.user!.id]
      );
      return {
        predictions: result.rows.map((row) => ({
          id: Number(row.id),
          matchId: String(row.match_id),
          userId: Number(row.user_id),
          innings: Number(row.innings),
          over: Number(row.over_num),
          bucket: String(row.bucket),
          actualRuns: row.actual_runs !== null ? Number(row.actual_runs) : null,
          actualBucket: row.actual_bucket ? String(row.actual_bucket) : null,
          points: row.points !== null ? Number(row.points) : null,
          scoredAt: row.scored_at ? new Date(row.scored_at).toISOString() : null,
          createdAt: new Date(row.created_at).toISOString(),
        })),
      };
    }
  );

  app.get<{ Params: { id: string } }>('/api/matches/:id/leaderboard', async (request, reply) => {
    const matchId = request.params.id;
    const matchExists = await pool.query(`SELECT 1 FROM matches WHERE id = $1`, [matchId]);
    if (matchExists.rows.length === 0) {
      return reply.code(404).send({ error: 'Match not found' });
    }

    const result = await pool.query(
      `SELECT
         u.id AS user_id,
         u.name AS name,
         COALESCE(SUM(COALESCE(p.points, 0)), 0)::int AS points,
         COUNT(p.id)::int AS predictions_count,
         COUNT(CASE WHEN p.points = 10 THEN 1 END)::int AS exact_hits
       FROM predictions p
       JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1
       GROUP BY u.id, u.name
       ORDER BY points DESC, exact_hits DESC, u.name ASC`,
      [matchId]
    );

    return {
      leaderboard: result.rows.map((row) => ({
        userId: Number(row.user_id),
        name: String(row.name),
        points: Number(row.points),
        predictionsCount: Number(row.predictions_count),
        exactHits: Number(row.exact_hits),
      })),
    };
  });
}
