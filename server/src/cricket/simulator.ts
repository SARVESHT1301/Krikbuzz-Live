import type pg from 'pg';
import type { KrikbuzzAI } from '../ai/gemini.js';
import type { RedisHub } from '../redis/client.js';
import { commitDelivery, resetDemoMatch } from './engine.js';

export type BroadcastPhase = 'live_ball' | 'over_break' | 'innings_break';

export interface BroadcastStatus {
  phase: BroadcastPhase;
  statusMessage: string | null;
  completedOver?: number | null;
  nextOver?: number | null;
  resumeInMs?: number | null;
  resumeAt?: number | null;
}

export interface SimulatorTimingOptions {
  overBreakMs?: number;
  inningsBreakMs?: number;
  postMatchPauseMs?: number;
}

export class DemoMatchSimulator {
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;
  private pendingReset = false;
  private state: BroadcastStatus = {
    phase: 'live_ball',
    statusMessage: null,
    completedOver: null,
    nextOver: null,
    resumeInMs: null,
    resumeAt: null,
  };

  private readonly overBreakMs: number;
  private readonly inningsBreakMs: number;
  private readonly postMatchPauseMs: number;

  constructor(
    private readonly pool: pg.Pool,
    private readonly redisHub: RedisHub,
    private readonly ai: KrikbuzzAI,
    options: SimulatorTimingOptions | number = {}
  ) {
    if (typeof options === 'number') {
      this.overBreakMs = 9000;
      this.inningsBreakMs = 12000;
      this.postMatchPauseMs = 10000;
    } else {
      this.overBreakMs = options.overBreakMs ?? 9000;
      this.inningsBreakMs = options.inningsBreakMs ?? 12000;
      this.postMatchPauseMs = options.postMatchPauseMs ?? 10000;
    }
  }

  public getStatus(): BroadcastStatus {
    const remaining =
      this.state.resumeAt !== null && this.state.resumeAt !== undefined
        ? Math.max(0, this.state.resumeAt - Date.now())
        : null;
    return {
      phase: this.state.phase,
      statusMessage: this.state.statusMessage,
      completedOver: this.state.completedOver ?? null,
      nextOver: this.state.nextOver ?? null,
      resumeInMs: remaining,
      resumeAt: this.state.resumeAt ?? null,
    };
  }

  public start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    console.log(
      `[Demo Simulator] Starting broadcast scheduler for 'demo' (2.2s-2.9s intra-over, ${this.overBreakMs}ms over break, ${this.inningsBreakMs}ms innings break)`
    );
    this.scheduleNext(1500);
  }

  public stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNext(delayMs: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.tick();
    }, delayMs);
    this.timer.unref?.();
  }

  private async emitStatus(
    phase: BroadcastPhase,
    message: string | null,
    resumeInMs: number | null,
    completedOver: number | null = null,
    nextOver: number | null = null
  ): Promise<void> {
    this.state = {
      phase,
      statusMessage: message,
      completedOver,
      nextOver,
      resumeInMs,
      resumeAt: resumeInMs !== null ? Date.now() + resumeInMs : null,
    };
    await this.redisHub.publish('demo', {
      type: 'match_status',
      matchId: 'demo',
      phase,
      completedOver,
      nextOver,
      message,
      resumeInMs,
    });
  }

  /**
   * Standard intra-over run-up & field-reset jitter: strictly 2.2s–2.9s (<= 3.0s).
   */
  private randomBallDelayMs(): number {
    return Math.floor(2200 + Math.random() * 700);
  }

  private async tick(): Promise<void> {
    if (this.stopped) return;
    let nextDelay = this.randomBallDelayMs();

    try {
      if (this.pendingReset) {
        this.pendingReset = false;
        await resetDemoMatch(this.pool, this.redisHub);
        await this.emitStatus('live_ball', 'New live match underway!', this.randomBallDelayMs());
        this.scheduleNext(2200);
        return;
      }

      const statusRes = await this.pool.query(
        `SELECT status, result_text, target_runs, batting_team, max_overs FROM matches WHERE id = 'demo'`
      );
      if (statusRes.rows.length === 0) {
        this.scheduleNext(3000);
        return;
      }

      if (String(statusRes.rows[0].status) === 'completed') {
        const resText = statusRes.rows[0].result_text
          ? String(statusRes.rows[0].result_text)
          : 'Match complete!';
        await this.emitStatus(
          'innings_break',
          `${resText} — Next match starts shortly`,
          this.postMatchPauseMs
        );
        this.pendingReset = true;
        this.scheduleNext(this.postMatchPauseMs);
        return;
      }

      const result = await commitDelivery(this.pool, this.redisHub, this.ai, 'demo');
      const { ball, inningsEnded, matchCompleted } = result;

      if (matchCompleted) {
        const doneRes = await this.pool.query(`SELECT result_text FROM matches WHERE id = 'demo'`);
        const resText = doneRes.rows[0]?.result_text
          ? String(doneRes.rows[0].result_text)
          : 'Match complete!';
        await this.emitStatus(
          'innings_break',
          `${resText} — Next live match starts soon`,
          this.postMatchPauseMs
        );
        this.pendingReset = true;
        nextDelay = this.postMatchPauseMs;
      } else if (inningsEnded === 1) {
        const mRes = await this.pool.query(
          `SELECT target_runs, batting_team, max_overs FROM matches WHERE id = 'demo'`
        );
        const target = mRes.rows[0]?.target_runs ?? 1;
        const chaser = String(mRes.rows[0]?.batting_team ?? 'Chasing side');
        const maxOvers = Number(mRes.rows[0]?.max_overs ?? 20);
        const rrr = (target / maxOvers).toFixed(2);
        await this.emitStatus(
          'innings_break',
          `Innings Break — ${chaser} need ${target} runs in ${maxOvers}.0 overs • RRR ${rrr}`,
          this.inningsBreakMs
        );
        nextDelay = this.inningsBreakMs;
      } else if (ball.isLegal && ball.ballInOver === 6) {
        const completedOver = ball.over;
        const nextOver = ball.over + 1;
        await this.emitStatus(
          'over_break',
          `End of Over ${completedOver} • Change of ends — Predictions open for Over ${nextOver}!`,
          this.overBreakMs,
          completedOver,
          nextOver
        );
        nextDelay = this.overBreakMs;
      } else if (ball.isWicket) {
        await this.emitStatus(
          'live_ball',
          'New batter walking out to the middle...',
          3500
        );
        nextDelay = 3500;
      } else if (ball.runsBatter === 6) {
        await this.emitStatus(
          'live_ball',
          'Ball retrieved from the stands...',
          3000
        );
        nextDelay = 3000;
      } else {
        if (this.state.phase !== 'live_ball' || this.state.statusMessage !== null) {
          await this.emitStatus('live_ball', null, null);
        }
        nextDelay = this.randomBallDelayMs();
      }
    } catch (err) {
      console.error('[Demo Simulator Error]', (err as Error).message);
      nextDelay = 3000;
    }

    this.scheduleNext(nextDelay);
  }
}
