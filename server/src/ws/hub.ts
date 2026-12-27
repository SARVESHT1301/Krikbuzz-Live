import type http from 'node:http';
import type pg from 'pg';
import { WebSocket, WebSocketServer } from 'ws';
import type { MatchEventPayload, RedisHub } from '../redis/client.js';

export interface BallWireEvent {
  type: 'ball';
  matchId: string;
  seq: number;
  innings: number;
  over: number;
  ballInOver: number;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBatter: number;
  runsExtras: number;
  extraType: string | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  totalRuns: number;
  totalWickets: number;
  overs: string;
  runRate: number;
  commentary: string | null;
  createdAt: string;
}

export function formatBallRow(row: Record<string, unknown>): BallWireEvent {
  return {
    type: 'ball',
    matchId: String(row.match_id),
    seq: Number(row.seq),
    innings: Number(row.innings),
    over: Number(row.over_num),
    ballInOver: Number(row.ball_in_over),
    batter: String(row.batter),
    nonStriker: String(row.non_striker ?? ''),
    bowler: String(row.bowler),
    runsBatter: Number(row.runs_batter),
    runsExtras: Number(row.runs_extras),
    extraType: row.extra_type ? String(row.extra_type) : null,
    isLegal: Boolean(row.is_legal),
    isWicket: Boolean(row.is_wicket),
    wicketType: row.wicket_type ? String(row.wicket_type) : null,
    totalRuns: Number(row.total_runs),
    totalWickets: Number(row.total_wickets),
    overs: String(row.overs),
    runRate: Number(row.run_rate),
    commentary: row.commentary ? String(row.commentary) : null,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at ?? new Date().toISOString()),
  };
}

interface ManagedSocket extends WebSocket {
  matchId: string;
  isReplaying: boolean;
  replayBuffer: MatchEventPayload[];
  isAlive: boolean;
}

export class WebSocketHub {
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, Set<ManagedSocket>>();
  private readonly pool: pg.Pool;
  private readonly redisHub: RedisHub;
  private readonly unsubscribeRedis: () => void;
  private readonly heartbeatTimer: NodeJS.Timeout;

  constructor(server: http.Server, pool: pg.Pool, redisHub: RedisHub) {
    this.pool = pool;
    this.redisHub = redisHub;
    this.wss = new WebSocketServer({ noServer: true });

    this.unsubscribeRedis = this.redisHub.onEvent((matchId, event) => {
      this.fanOut(matchId, event);
    });

    server.on('upgrade', (req, socket, head) => {
      try {
        const host = req.headers.host ?? 'localhost';
        const url = new URL(req.url ?? '/', `http://${host}`);
        if (url.pathname !== '/ws') {
          socket.destroy();
          return;
        }
        this.wss.handleUpgrade(req, socket, head, (ws) => {
          void this.handleConnection(ws as ManagedSocket, url);
        });
      } catch {
        socket.destroy();
      }
    });

    this.heartbeatTimer = setInterval(() => {
      for (const room of this.rooms.values()) {
        for (const client of room) {
          if (!client.isAlive) {
            client.terminate();
            room.delete(client);
            continue;
          }
          client.isAlive = false;
          if (client.readyState === WebSocket.OPEN) {
            client.ping();
          }
        }
      }
    }, 30_000);
    this.heartbeatTimer.unref?.();
  }

  private getRoom(matchId: string): Set<ManagedSocket> {
    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(matchId, room);
    }
    return room;
  }

  private safeSend(ws: ManagedSocket, payload: MatchEventPayload): boolean {
    if (ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Fans out an event received from Redis Pub/Sub to every socket in the match room.
   * Sockets still running historical DB replay buffer events so zero gaps/duplicates occur.
   */
  public fanOut(matchId: string, event: MatchEventPayload): void {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) return;
    const serialized = JSON.stringify(event);

    for (const ws of room) {
      if (ws.readyState !== WebSocket.OPEN) {
        room.delete(ws);
        continue;
      }
      if (ws.isReplaying) {
        ws.replayBuffer.push(event);
      } else {
        try {
          ws.send(serialized);
        } catch {
          room.delete(ws);
        }
      }
    }
  }

  /**
   * Exact Zero-Gap / Zero-Duplicate Reconnect Replay Algorithm:
   * 1. Immediately register socket in match room with isReplaying = true, replayBuffer = []
   * 2. Query PostgreSQL for balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC
   * 3. Stream all historical rows over socket, tracking highestSentSeq = S
   * 4. Drain replayBuffer (sending only ball msgs with seq > highestSentSeq, plus non-ball msgs),
   *    then set isReplaying = false and clear replayBuffer.
   */
  private async handleConnection(ws: ManagedSocket, url: URL): Promise<void> {
    const matchId = url.searchParams.get('matchId')?.trim() || 'demo';
    const sinceRaw = url.searchParams.get('since');
    const parsedSince = sinceRaw !== null ? Number(sinceRaw) : 0;
    const since = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;

    ws.matchId = matchId;
    ws.isReplaying = true;
    ws.replayBuffer = [];
    ws.isAlive = true;

    const room = this.getRoom(matchId);
    room.add(ws);

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('close', () => {
      room.delete(ws);
      ws.replayBuffer = [];
    });

    ws.on('error', () => {
      room.delete(ws);
      ws.replayBuffer = [];
    });

    try {
      // Ensure Redis subscription for this match room is active
      await this.redisHub.ensureSubscribed(matchId);

      // Step 2: Query PostgreSQL for missed historical balls
      let highestSentSeq = since;
      const shouldReplay = sinceRaw !== null && sinceRaw !== '';
      if (shouldReplay || since >= 0) {
        const result = await this.pool.query(
          `SELECT * FROM balls
           WHERE match_id = $1 AND seq > $2
           ORDER BY seq ASC`,
          [matchId, since]
        );

        // Step 3: Stream historical rows in exact seq ASC order
        for (const row of result.rows) {
          if (ws.readyState !== WebSocket.OPEN) return;
          const ball = formatBallRow(row);
          this.safeSend(ws, ball as unknown as MatchEventPayload);
          if (ball.seq > highestSentSeq) {
            highestSentSeq = ball.seq;
          }
        }
      }

      // Step 4: Drain replayBuffer with strict deduplication on ball.seq
      // Separate ball events (sorted by seq) from non-ball events (preserve arrival order)
      while (ws.replayBuffer.length > 0 && ws.readyState === WebSocket.OPEN) {
        const batch = ws.replayBuffer;
        ws.replayBuffer = [];

        const bufferedBalls = batch
          .filter((msg) => msg.type === 'ball' && typeof msg.seq === 'number')
          .sort((a, b) => Number(a.seq) - Number(b.seq));
        const otherEvents = batch.filter((msg) => msg.type !== 'ball');

        for (const msg of bufferedBalls) {
          const seq = Number(msg.seq);
          if (seq > highestSentSeq) {
            this.safeSend(ws, msg);
            highestSentSeq = seq;
          }
        }

        for (const msg of otherEvents) {
          this.safeSend(ws, msg);
        }
      }
    } catch (err) {
      console.error('[WS Replay Error]', err);
    } finally {
      ws.isReplaying = false;
      ws.replayBuffer = [];
    }
  }

  public getConnectionCount(matchId?: string): number {
    if (matchId) return this.rooms.get(matchId)?.size ?? 0;
    let total = 0;
    for (const room of this.rooms.values()) total += room.size;
    return total;
  }

  public async close(): Promise<void> {
    clearInterval(this.heartbeatTimer);
    this.unsubscribeRedis();
    for (const room of this.rooms.values()) {
      for (const client of room) {
        try {
          client.close();
        } catch {
          // ignore
        }
      }
      room.clear();
    }
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
