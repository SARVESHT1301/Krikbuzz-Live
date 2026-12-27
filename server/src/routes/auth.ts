import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import {
  hashPassword,
  signToken,
  verifyPassword,
  type AuthUser,
} from '../auth/jwt.js';

interface SignupBody {
  email?: string;
  password?: string;
  name?: string;
}

interface LoginBody {
  email?: string;
  password?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function registerAuthRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  jwtSecret: string,
  requireAuth: (req: any, reply: any) => Promise<void>
): void {
  app.post<{ Body: SignupBody }>('/api/auth/signup', async (request, reply) => {
    const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
    const password = typeof request.body?.password === 'string' ? request.body.password : '';
    const name = typeof request.body?.name === 'string' ? request.body.name.trim() : '';

    if (!EMAIL_RE.test(email)) {
      return reply.code(400).send({ error: 'Please provide a valid email address' });
    }
    if (name.length < 2) {
      return reply.code(400).send({ error: 'Display name must be at least 2 characters' });
    }
    if (password.length < 6) {
      return reply.code(400).send({ error: 'Password must be at least 6 characters' });
    }

    const passwordHash = await hashPassword(password);

    try {
      const result = await pool.query(
        `INSERT INTO users (email, password_hash, name, role)
         VALUES ($1, $2, $3, 'fan')
         RETURNING id, email, name, role`,
        [email, passwordHash, name]
      );
      const row = result.rows[0];
      const user: AuthUser = {
        id: Number(row.id),
        email: String(row.email),
        name: String(row.name),
        role: row.role === 'admin' ? 'admin' : 'fan',
      };
      const token = signToken(user, jwtSecret);
      return reply.code(201).send({ token, user });
    } catch (err: any) {
      if (err?.code === '23505') {
        return reply.code(409).send({ error: 'Email already registered' });
      }
      throw err;
    }
  });

  app.post<{ Body: LoginBody }>('/api/auth/login', async (request, reply) => {
    const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
    const password = typeof request.body?.password === 'string' ? request.body.password : '';

    if (!email || !password) {
      return reply.code(400).send({ error: 'Email and password are required' });
    }

    const result = await pool.query(
      `SELECT id, email, name, role, password_hash
       FROM users
       WHERE email = $1`,
      [email]
    );
    if (result.rows.length === 0) {
      return reply.code(401).send({ error: 'Invalid email or password' });
    }

    const row = result.rows[0];
    const ok = await verifyPassword(password, String(row.password_hash));
    if (!ok) {
      return reply.code(401).send({ error: 'Invalid email or password' });
    }

    const user: AuthUser = {
      id: Number(row.id),
      email: String(row.email),
      name: String(row.name),
      role: row.role === 'admin' ? 'admin' : 'fan',
    };
    const token = signToken(user, jwtSecret);
    return reply.code(200).send({ token, user });
  });

  app.get('/api/auth/me', { preHandler: [requireAuth] }, async (request, reply) => {
    if (!request.user) {
      return reply.code(401).send({ error: 'Authentication required' });
    }
    return reply.code(200).send({ user: request.user });
  });
}
