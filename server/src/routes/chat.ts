import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { KrikbuzzAI } from '../ai/gemini.js';
import type { RedisHub } from '../redis/client.js';

interface ChatBody {
  text?: string;
}

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 10_000;

export function registerChatRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  redisHub: RedisHub,
  ai: KrikbuzzAI,
  requireAuth: (req: any, reply: any) => Promise<void>
): void {
  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>(
    '/api/matches/:id/chat',
    async (request, reply) => {
      const matchId = request.params.id;
      const matchExists = await pool.query(`SELECT 1 FROM matches WHERE id = $1`, [matchId]);
      if (matchExists.rows.length === 0) {
        return reply.code(404).send({ error: 'Match not found' });
      }
      const limit = Math.min(200, Math.max(1, Number(request.query?.limit ?? 100) || 100));
      const result = await pool.query(
        `SELECT id, match_id, user_id, user_name, user_role, text, created_at
         FROM chat_messages
         WHERE match_id = $1
         ORDER BY created_at DESC, id DESC
         LIMIT $2`,
        [matchId, limit]
      );

      const messages = result.rows.reverse().map((row) => ({
        id: Number(row.id),
        matchId: String(row.match_id),
        userId: Number(row.user_id),
        userName: String(row.user_name),
        userRole: String(row.user_role),
        text: String(row.text),
        createdAt: new Date(row.created_at).toISOString(),
      }));

      return { messages };
    }
  );

  app.post<{ Params: { id: string }; Body: ChatBody }>(
    '/api/matches/:id/chat',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const matchId = request.params.id;
      const user = request.user!;
      const text = typeof request.body?.text === 'string' ? request.body.text.trim() : '';

      if (!text || text.length > 500) {
        return reply.code(400).send({
          error: 'Message text must be between 1 and 500 characters',
        });
      }

      const matchExists = await pool.query(`SELECT 1 FROM matches WHERE id = $1`, [matchId]);
      if (matchExists.rows.length === 0) {
        return reply.code(404).send({ error: 'Match not found' });
      }

      // Rate Limit: max 5 messages per 10 seconds per user via Redis INCR + PEXPIRE
      const rateKey = `chat:ratelimit:${user.id}`;
      const rl = await redisHub.checkRateLimit(rateKey, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
      if (!rl.allowed) {
        return reply.code(429).send({
          error: 'Rate limit exceeded: max 5 messages per 10 seconds',
          retryAfterMs: rl.retryAfterMs,
        });
      }

      // AI Moderation: block hate speech, slurs, harassment, threats, profanity/abuse
      const mod = await ai.moderateChat(text);
      if (mod.flagged) {
        return reply.code(422).send({
          error: 'Message blocked by moderation',
          reason: mod.reason,
        });
      }

      const insertRes = await pool.query(
        `INSERT INTO chat_messages (match_id, user_id, user_name, user_role, text)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, match_id, user_id, user_name, user_role, text, created_at`,
        [matchId, user.id, user.name, user.role, text]
      );
      const row = insertRes.rows[0];
      const message = {
        id: Number(row.id),
        matchId: String(row.match_id),
        userId: Number(row.user_id),
        userName: String(row.user_name),
        userRole: String(row.user_role),
        text: String(row.text),
        createdAt: new Date(row.created_at).toISOString(),
      };

      await redisHub.publish(matchId, { type: 'chat', message });
      return reply.code(201).send({ message });
    }
  );
}
