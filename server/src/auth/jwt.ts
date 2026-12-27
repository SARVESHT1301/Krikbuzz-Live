import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type pg from 'pg';
import type { FastifyReply, FastifyRequest } from 'fastify';

export type UserRole = 'fan' | 'admin';

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: UserRole;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthUser;
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signToken(user: AuthUser, secret: string): string {
  return jwt.sign(
    {
      sub: String(user.id),
      email: user.email,
      name: user.name,
      role: user.role,
    },
    secret,
    { expiresIn: '7d' }
  );
}

export function verifyToken(token: string, secret: string): AuthUser {
  const payload = jwt.verify(token, secret) as jwt.JwtPayload;
  const id = Number(payload.sub);
  if (!Number.isFinite(id) || !payload.email || !payload.role) {
    throw new Error('Invalid token payload');
  }
  return {
    id,
    email: String(payload.email),
    name: String(payload.name ?? ''),
    role: payload.role === 'admin' ? 'admin' : 'fan',
  };
}

export function extractBearerToken(authHeader?: string): string | null {
  if (!authHeader) return null;
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') return null;
  return parts[1] || null;
}

export function createAuthHooks(jwtSecret: string, pool?: pg.Pool) {
  async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const token = extractBearerToken(request.headers.authorization);
    if (!token) {
      await reply.code(401).send({ error: 'Authentication required' });
      return;
    }

    let decoded: AuthUser;
    try {
      decoded = verifyToken(token, jwtSecret);
    } catch {
      await reply.code(401).send({ error: 'Invalid or expired token' });
      return;
    }

    if (pool) {
      const result = await pool.query(
        `SELECT id, email, name, role FROM users WHERE id = $1`,
        [decoded.id]
      );
      if (result.rows.length === 0) {
        await reply.code(401).send({ error: 'User session no longer valid' });
        return;
      }
      const row = result.rows[0];
      request.user = {
        id: Number(row.id),
        email: String(row.email),
        name: String(row.name),
        role: row.role === 'admin' ? 'admin' : 'fan',
      };
      return;
    }

    request.user = decoded;
  }

  async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    await requireAuth(request, reply);
    if (reply.sent) return;
    if (request.user?.role !== 'admin') {
      await reply.code(403).send({ error: 'Forbidden: admin role required' });
    }
  }

  return { requireAuth, requireAdmin };
}
