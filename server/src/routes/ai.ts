import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { KrikbuzzAI, RecentBallContext } from '../ai/gemini.js';
import { buildGroundedMatchStats } from '../cricket/stats.js';

interface AskBody {
  question?: string;
  context?: Record<string, unknown>;
}

export function registerAIRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  ai: KrikbuzzAI
): void {
  app.post<{ Params: { id: string }; Body: AskBody }>(
    '/api/matches/:id/ask',
    async (request, reply) => {
      const matchId = request.params.id;
      const question =
        typeof request.body?.question === 'string' ? request.body.question.trim() : '';

      if (!question) {
        return reply.code(400).send({ error: 'Question is required' });
      }

      const stats = await buildGroundedMatchStats(pool, matchId);
      if (!stats) {
        return reply.code(404).send({ error: 'Match not found' });
      }

      // Attach last 10 commentary deliveries strictly from authoritative PostgreSQL records
      const recentRes = await pool.query(
        `SELECT seq, innings, over_num, ball_in_over, batter, bowler,
                runs_batter, runs_extras, extra_type, is_wicket, wicket_type,
                total_runs, total_wickets, overs, commentary
         FROM balls
         WHERE match_id = $1 AND innings = $2
         ORDER BY seq DESC
         LIMIT 10`,
        [matchId, stats.currentInnings]
      );

      const recentBalls: RecentBallContext[] = recentRes.rows.reverse().map((r) => ({
        seq: Number(r.seq),
        over: Number(r.over_num),
        ballInOver: Number(r.ball_in_over),
        batter: String(r.batter),
        bowler: String(r.bowler),
        runsBatter: Number(r.runs_batter),
        runsExtras: Number(r.runs_extras),
        extraType: r.extra_type ? String(r.extra_type) : null,
        isWicket: Boolean(r.is_wicket),
        wicketType: r.wicket_type ? String(r.wicket_type) : null,
        totalRuns: Number(r.total_runs),
        totalWickets: Number(r.total_wickets),
        overs: String(r.overs),
        commentary: r.commentary ? String(r.commentary) : null,
      }));

      const answer = await ai.answerMatchQuestion(stats, question, recentBalls);
      return reply.code(200).send({ answer });
    }
  );
}
