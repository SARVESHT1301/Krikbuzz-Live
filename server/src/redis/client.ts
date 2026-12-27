import { Redis } from 'ioredis';

export type MatchEventPayload = Record<string, unknown> & {
  type: string;
  matchId?: string;
  seq?: number;
};

export type MatchEventHandler = (matchId: string, event: MatchEventPayload) => void;

export function matchChannel(matchId: string): string {
  return `match:${matchId}:events`;
}

interface RateLimitEntry {
  count: number;
  expiresAt: number;
}

export class RedisHub {
  public pub: Redis | null = null;
  public sub: Redis | null = null;
  private mode: 'redis' | 'memory' = 'redis';
  private readonly subscribedChannels = new Set<string>();
  private readonly handlers = new Set<MatchEventHandler>();
  private readonly memoryRateLimits = new Map<string, RateLimitEntry>();
  private closed = false;

  private constructor(
    private readonly redisUrl: string,
    private readonly redisRequired: boolean
  ) {}

  public get activeMode(): 'redis' | 'memory' {
    return this.mode;
  }

  /**
   * Connects to Redis when available (Docker / cloud / local Redis / CI).
   * If Redis is unreachable on local startup and REDIS_REQUIRED is false,
   * cleanly falls back to single-instance in-memory Pub/Sub & rate limiting.
   */
  public static async create(redisUrl: string, redisRequired = false): Promise<RedisHub> {
    const hub = new RedisHub(redisUrl, redisRequired);
    await hub.connect();
    return hub;
  }

  private async connect(): Promise<void> {
    const probePub = new Redis(this.redisUrl, {
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      enableReadyCheck: false,
      lazyConnect: true,
      retryStrategy: () => null,
    });
    const probeSub = new Redis(this.redisUrl, {
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      enableReadyCheck: false,
      lazyConnect: true,
      retryStrategy: () => null,
    });

    // Prevent unhandled 'error' event warnings during probe
    const suppressError = () => undefined;
    probePub.on('error', suppressError);
    probeSub.on('error', suppressError);

    try {
      await Promise.all([probePub.connect(), probeSub.connect()]);
      await probePub.ping();

      probePub.off('error', suppressError);
      probeSub.off('error', suppressError);

      probePub.on('error', (err) => {
        if (!this.closed) console.error('[Redis pub error]', err.message || err);
      });
      probeSub.on('error', (err) => {
        if (!this.closed) console.error('[Redis sub error]', err.message || err);
      });

      probeSub.on('message', (channel: string, raw: string) => {
        const match = /^match:(.+):events$/.exec(channel);
        if (!match) return;
        const matchId = match[1];
        let parsed: MatchEventPayload;
        try {
          parsed = JSON.parse(raw) as MatchEventPayload;
        } catch {
          return;
        }
        for (const handler of this.handlers) {
          handler(matchId, parsed);
        }
      });

      this.pub = probePub;
      this.sub = probeSub;
      this.mode = 'redis';
    } catch (err) {
      probePub.disconnect();
      probeSub.disconnect();

      if (this.redisRequired) {
        throw err;
      }

      this.mode = 'memory';
      console.warn(
        `[Redis] Unreachable at ${this.redisUrl} — running in single-instance in-memory Pub/Sub & rate-limit mode.`
      );
    }
  }

  onEvent(handler: MatchEventHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  async ensureSubscribed(matchId: string): Promise<void> {
    const channel = matchChannel(matchId);
    if (this.subscribedChannels.has(channel)) return;
    this.subscribedChannels.add(channel);

    if (this.mode === 'redis' && this.sub) {
      await this.sub.subscribe(channel);
    }
  }

  async publish(matchId: string, event: MatchEventPayload): Promise<void> {
    const enriched: MatchEventPayload = { ...event, matchId };

    if (this.mode === 'redis' && this.pub) {
      const channel = matchChannel(matchId);
      await this.pub.publish(channel, JSON.stringify(enriched));
      return;
    }

    // In-memory single-instance fan-out (preserves async delivery order)
    queueMicrotask(() => {
      if (this.closed) return;
      for (const handler of this.handlers) {
        handler(matchId, enriched);
      }
    });
  }

  /**
   * Fixed-window rate limiter using Redis INCR + PEXPIRE (or in-memory fallback).
   * Returns { allowed: true, count } or { allowed: false, count, retryAfterMs }.
   */
  async checkRateLimit(
    key: string,
    maxRequests: number,
    windowMs: number
  ): Promise<{ allowed: boolean; count: number; retryAfterMs: number }> {
    if (this.mode === 'redis' && this.pub) {
      const count = await this.pub.incr(key);
      if (count === 1) {
        await this.pub.pexpire(key, windowMs);
      } else {
        const ttl = await this.pub.pttl(key);
        if (ttl < 0) {
          await this.pub.pexpire(key, windowMs);
        }
      }
      if (count > maxRequests) {
        const ttl = await this.pub.pttl(key);
        return { allowed: false, count, retryAfterMs: ttl > 0 ? ttl : windowMs };
      }
      return { allowed: true, count, retryAfterMs: 0 };
    }

    // In-memory fixed-window equivalent
    const now = Date.now();
    const existing = this.memoryRateLimits.get(key);
    let entry: RateLimitEntry;
    if (!existing || now >= existing.expiresAt) {
      entry = { count: 1, expiresAt: now + windowMs };
      this.memoryRateLimits.set(key, entry);
    } else {
      existing.count += 1;
      entry = existing;
    }

    if (entry.count > maxRequests) {
      return {
        allowed: false,
        count: entry.count,
        retryAfterMs: Math.max(0, entry.expiresAt - now),
      };
    }
    return { allowed: true, count: entry.count, retryAfterMs: 0 };
  }

  async close(): Promise<void> {
    this.closed = true;
    const ops: Promise<unknown>[] = [];
    if (this.pub) ops.push(this.pub.quit().catch(() => this.pub?.disconnect()));
    if (this.sub) ops.push(this.sub.quit().catch(() => this.sub?.disconnect()));
    await Promise.allSettled(ops);
  }
}
