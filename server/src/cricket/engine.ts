import type pg from 'pg';
import type { KrikbuzzAI } from '../ai/gemini.js';
import type { RedisHub } from '../redis/client.js';
import { formatBallRow, type BallWireEvent } from '../ws/hub.js';
import { buildGroundedMatchStats, formatOversFromLegalBalls } from './stats.js';
import { getSquad } from './teams.js';

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye' | null;
export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface DeliveryInput {
  runsBatter?: number;
  runsExtras?: number;
  extraType?: string | null;
  isWicket?: boolean;
  wicketType?: string | null;
  batter?: string;
  bowler?: string;
}

export interface ScoredPredictionEvent {
  type: 'prediction_score';
  matchId: string;
  innings: number;
  over: number;
  actualRuns: number;
  actualBucket: PredictionBucket;
  updatedCount: number;
}

export interface CommitBallResult {
  ball: BallWireEvent;
  scoredPredictions: ScoredPredictionEvent | null;
  inningsEnded: number | null;
  matchCompleted: boolean;
}

export function normalizeExtraType(raw?: string | null): ExtraType {
  if (!raw) return null;
  const v = String(raw).trim().toLowerCase().replace(/[\s_-]/g, '');
  if (!v || v === 'none' || v === 'null') return null;
  if (v === 'wide' || v === 'wd' || v === 'w') return 'wide';
  if (v === 'noball' || v === 'nb') return 'noball';
  if (v === 'bye' || v === 'b') return 'bye';
  if (v === 'legbye' || v === 'lb') return 'legbye';
  return null;
}

export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function bucketIndex(bucket: string): number {
  if (bucket === '0-5') return 0;
  if (bucket === '6-10') return 1;
  return 2;
}

export function pointsForPrediction(predictedBucket: string, actualRuns: number): {
  actualBucket: PredictionBucket;
  points: number;
} {
  const actualBucket = bucketForRuns(actualRuns);
  const diff = Math.abs(bucketIndex(predictedBucket) - bucketIndex(actualBucket));
  const points = diff === 0 ? 10 : diff === 1 ? 3 : 0;
  return { actualBucket, points };
}

export function pickRandomDelivery(): DeliveryInput {
  const roll = Math.random();
  if (roll < 0.04) {
    return { extraType: 'wide', runsExtras: 1, runsBatter: 0, isWicket: false };
  }
  if (roll < 0.06) {
    const batHit = Math.random() < 0.45 ? 1 : Math.random() < 0.7 ? 4 : 0;
    return { extraType: 'noball', runsExtras: 1, runsBatter: batHit, isWicket: false };
  }
  if (roll < 0.08) {
    return { extraType: 'legbye', runsExtras: Math.random() < 0.75 ? 1 : 2, runsBatter: 0, isWicket: false };
  }
  if (roll < 0.09) {
    return { extraType: 'bye', runsExtras: 1, runsBatter: 0, isWicket: false };
  }
  if (roll < 0.145) {
    const types = ['caught', 'bowled', 'lbw', 'caught_behind', 'run_out'];
    const wicketType = types[Math.floor(Math.random() * types.length)];
    return { runsBatter: 0, runsExtras: 0, extraType: null, isWicket: true, wicketType };
  }
  if (roll < 0.39) return { runsBatter: 0, runsExtras: 0, extraType: null, isWicket: false };
  if (roll < 0.71) return { runsBatter: 1, runsExtras: 0, extraType: null, isWicket: false };
  if (roll < 0.81) return { runsBatter: 2, runsExtras: 0, extraType: null, isWicket: false };
  if (roll < 0.825) return { runsBatter: 3, runsExtras: 0, extraType: null, isWicket: false };
  if (roll < 0.94) return { runsBatter: 4, runsExtras: 0, extraType: null, isWicket: false };
  return { runsBatter: 6, runsExtras: 0, extraType: null, isWicket: false };
}

/**
 * Atomically records one delivery for a match using SELECT ... FOR UPDATE.
 * Guarantees strictly monotonic seq, accurate cricket math, prediction auto-scoring,
 * and instant Redis fan-out. Triggers non-blocking AI commentary & G2 summary afterwards.
 */
export async function commitDelivery(
  pool: pg.Pool,
  redisHub: RedisHub,
  ai: KrikbuzzAI,
  matchId: string,
  override?: DeliveryInput
): Promise<CommitBallResult> {
  const input: DeliveryInput =
    override && Object.keys(override).length > 0 ? override : pickRandomDelivery();

  const client = await pool.connect();
  let committed: CommitBallResult;
  let commentaryMeta: {
    battingTeam: string;
    targetRuns: number | null;
    overRuns: number | null;
    isEndOfOver: boolean;
  };

  try {
    await client.query('BEGIN');

    const matchRes = await client.query(
      `SELECT * FROM matches WHERE id = $1 FOR UPDATE`,
      [matchId]
    );
    if (matchRes.rows.length === 0) {
      throw Object.assign(new Error(`Match not found: ${matchId}`), { statusCode: 404 });
    }
    const m = matchRes.rows[0];

    const maxOvers = Number(m.max_overs);
    const maxLegalBalls = maxOvers * 6;
    const currentInnings = Number(m.current_innings);
    const battingTeam = String(m.batting_team);
    const bowlingTeam = String(m.bowling_team);
    const battingSquad = getSquad(battingTeam);
    const bowlingSquad = getSquad(bowlingTeam);

    const legalBallsBefore = Number(m.legal_balls);
    const totalRunsBefore = Number(m.total_runs);
    const totalWicketsBefore = Number(m.total_wickets);
    const seq = Number(m.last_seq) + 1;

    const overNum = Math.floor(legalBallsBefore / 6);
    const extraType = normalizeExtraType(input.extraType);
    const isLegal = extraType !== 'wide' && extraType !== 'noball';

    let runsBatter = Number.isFinite(Number(input.runsBatter))
      ? Math.max(0, Math.floor(Number(input.runsBatter)))
      : 0;
    let runsExtras = Number.isFinite(Number(input.runsExtras))
      ? Math.max(0, Math.floor(Number(input.runsExtras)))
      : 0;

    if (extraType === 'wide') {
      runsBatter = 0;
      runsExtras = Math.max(1, runsExtras || 1);
    } else if (extraType === 'noball') {
      runsExtras = Math.max(1, runsExtras || 1);
    } else if (extraType === 'bye' || extraType === 'legbye') {
      runsBatter = 0;
      runsExtras = Math.max(1, runsExtras || 1);
    } else {
      runsExtras = 0;
    }

    const isWicket = Boolean(input.isWicket) && extraType !== 'wide';
    const wicketType = isWicket ? String(input.wicketType ?? 'caught') : null;

    const batter = input.batter?.trim() || String(m.striker);
    let nonStriker = String(m.non_striker);
    const bowler = input.bowler?.trim() || String(m.current_bowler);

    const legalBallsAfter = isLegal ? legalBallsBefore + 1 : legalBallsBefore;
    const ballInOver = isLegal ? (legalBallsBefore % 6) + 1 : legalBallsBefore % 6;
    const totalRunsAfter = totalRunsBefore + runsBatter + runsExtras;
    const totalWicketsAfter = isWicket ? Math.min(10, totalWicketsBefore + 1) : totalWicketsBefore;
    const overs = formatOversFromLegalBalls(legalBallsAfter);
    const runRate =
      legalBallsAfter > 0 ? Number(((totalRunsAfter / legalBallsAfter) * 6).toFixed(2)) : 0;

    const insertRes = await client.query(
      `INSERT INTO balls (
         match_id, seq, innings, over_num, ball_in_over,
         batter, non_striker, bowler,
         runs_batter, runs_extras, extra_type,
         is_legal, is_wicket, wicket_type,
         total_runs, total_wickets, overs, run_rate, commentary
       )
       VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8,
         $9, $10, $11,
         $12, $13, $14,
         $15, $16, $17, $18, NULL
       )
       RETURNING *`,
      [
        matchId,
        seq,
        currentInnings,
        overNum,
        ballInOver,
        batter,
        nonStriker,
        bowler,
        runsBatter,
        runsExtras,
        extraType,
        isLegal,
        isWicket,
        wicketType,
        totalRunsAfter,
        totalWicketsAfter,
        overs,
        runRate,
      ]
    );

    const ball = formatBallRow(insertRes.rows[0]);

    // Determine end of innings / over completion
    const overCompleted = isLegal && ballInOver === 6;
    const targetRuns = m.target_runs !== null && m.target_runs !== undefined ? Number(m.target_runs) : null;
    const targetChased = currentInnings === 2 && targetRuns !== null && totalRunsAfter >= targetRuns;
    const allOut = totalWicketsAfter >= 10;
    const oversFinished = legalBallsAfter >= maxLegalBalls;
    const inningsFinished = allOut || oversFinished || targetChased;

    // Auto-score predictions on 6th legal ball OR when innings ends mid-over
    let scoredPredictions: ScoredPredictionEvent | null = null;
    let completedOverRuns: number | null = null;
    if (overCompleted || inningsFinished) {
      const overRunsRes = await client.query(
        `SELECT COALESCE(SUM(runs_batter + runs_extras), 0) AS over_runs
         FROM balls
         WHERE match_id = $1 AND innings = $2 AND over_num = $3`,
        [matchId, currentInnings, overNum]
      );
      const actualRuns = Number(overRunsRes.rows[0]?.over_runs ?? 0);
      completedOverRuns = actualRuns;
      const actualBucket = bucketForRuns(actualRuns);

      const pendingRes = await client.query(
        `SELECT id, bucket FROM predictions
         WHERE match_id = $1 AND innings = $2 AND over_num = $3 AND scored_at IS NULL`,
        [matchId, currentInnings, overNum]
      );

      for (const pred of pendingRes.rows) {
        const { points } = pointsForPrediction(String(pred.bucket), actualRuns);
        await client.query(
          `UPDATE predictions
           SET actual_runs = $1, actual_bucket = $2, points = $3, scored_at = NOW()
           WHERE id = $4`,
          [actualRuns, actualBucket, points, pred.id]
        );
      }

      if (pendingRes.rows.length > 0) {
        scoredPredictions = {
          type: 'prediction_score',
          matchId,
          innings: currentInnings,
          over: overNum,
          actualRuns,
          actualBucket,
          updatedCount: pendingRes.rows.length,
        };
      }
    }

    // Update match state
    let nextInnings = currentInnings;
    let nextBattingTeam = battingTeam;
    let nextBowlingTeam = bowlingTeam;
    let nextRuns = totalRunsAfter;
    let nextWickets = totalWicketsAfter;
    let nextLegalBalls = legalBallsAfter;
    let nextStriker = batter;
    let nextNonStriker = nonStriker;
    let nextBowler = bowler;
    let nextBatterIndex = Number(m.next_batter_index);
    let nextBowlerIndex = Number(m.bowler_index);
    let nextStatus = String(m.status);
    let nextTargetRuns: number | null = targetRuns;
    let firstInningsRuns = m.first_innings_runs;
    let firstInningsWickets = m.first_innings_wickets;
    let firstInningsOvers = m.first_innings_overs;
    let resultText: string | null = m.result_text ? String(m.result_text) : null;
    let inningsEnded: number | null = null;
    let matchCompleted = false;

    if (inningsFinished) {
      inningsEnded = currentInnings;
      if (currentInnings === 1) {
        const nextBatSquad = getSquad(bowlingTeam);
        const nextBowlSquad = getSquad(battingTeam);
        firstInningsRuns = totalRunsAfter;
        firstInningsWickets = totalWicketsAfter;
        firstInningsOvers = overs;
        nextTargetRuns = totalRunsAfter + 1;
        nextInnings = 2;
        nextBattingTeam = bowlingTeam;
        nextBowlingTeam = battingTeam;
        nextRuns = 0;
        nextWickets = 0;
        nextLegalBalls = 0;
        nextStriker = nextBatSquad.batters[0];
        nextNonStriker = nextBatSquad.batters[1];
        nextBowler = nextBowlSquad.bowlers[0];
        nextBatterIndex = 2;
        nextBowlerIndex = 0;
        nextStatus = 'live';
      } else {
        nextStatus = 'completed';
        matchCompleted = true;
        if (targetChased) {
          resultText = `${battingTeam} won by ${10 - totalWicketsAfter} wickets`;
        } else if (targetRuns !== null && totalRunsAfter === targetRuns - 1) {
          resultText = 'Match tied';
        } else if (targetRuns !== null) {
          const margin = targetRuns - 1 - totalRunsAfter;
          resultText = `${bowlingTeam} won by ${margin} runs`;
        } else {
          resultText = `${battingTeam} finished ${totalRunsAfter}/${totalWicketsAfter}`;
        }
      }
    } else {
      // Handle wicket replacement
      if (isWicket && totalWicketsAfter < 10) {
        const incoming =
          battingSquad.batters[nextBatterIndex] ??
          `${battingSquad.shortName} Batter ${nextBatterIndex + 1}`;
        nextStriker = incoming;
        nextBatterIndex = Math.min(battingSquad.batters.length - 1, nextBatterIndex + 1);
      }

      // Rotate strike on odd running runs
      const runningRuns =
        runsBatter + (extraType === 'bye' || extraType === 'legbye' ? runsExtras : 0);
      if (runningRuns % 2 === 1) {
        [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
      }

      // Rotate strike and bowler at end of over (never bowl two consecutive overs with same bowler)
      if (overCompleted) {
        [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
        if (bowlingSquad.bowlers.length > 1) {
          let candidateIdx = (nextBowlerIndex + 1) % bowlingSquad.bowlers.length;
          if (bowlingSquad.bowlers[candidateIdx] === bowler) {
            candidateIdx = (candidateIdx + 1) % bowlingSquad.bowlers.length;
          }
          nextBowlerIndex = candidateIdx;
          nextBowler = bowlingSquad.bowlers[candidateIdx];
        }
      }
    }

    await client.query(
      `UPDATE matches
       SET last_seq = $1,
           current_innings = $2,
           status = $3,
           batting_team = $4,
           bowling_team = $5,
           total_runs = $6,
           total_wickets = $7,
           legal_balls = $8,
           target_runs = $9,
           first_innings_runs = $10,
           first_innings_wickets = $11,
           first_innings_overs = $12,
           striker = $13,
           non_striker = $14,
           current_bowler = $15,
           next_batter_index = $16,
           bowler_index = $17,
           result_text = $18,
           updated_at = NOW()
       WHERE id = $19`,
      [
        seq,
        nextInnings,
        nextStatus,
        nextBattingTeam,
        nextBowlingTeam,
        nextRuns,
        nextWickets,
        nextLegalBalls,
        nextTargetRuns,
        firstInningsRuns,
        firstInningsWickets,
        firstInningsOvers,
        nextStriker,
        nextNonStriker,
        nextBowler,
        nextBatterIndex,
        nextBowlerIndex,
        resultText,
        matchId,
      ]
    );

    await client.query('COMMIT');
    committed = { ball, scoredPredictions, inningsEnded, matchCompleted };
    commentaryMeta = {
      battingTeam,
      targetRuns,
      overRuns: overCompleted ? completedOverRuns : null,
      isEndOfOver: overCompleted,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  // Publish immediately via Redis Pub/Sub (NEVER wait for LLM)
  await redisHub.publish(matchId, committed.ball as unknown as Record<string, unknown> & { type: string });

  if (committed.scoredPredictions) {
    await redisHub.publish(
      matchId,
      committed.scoredPredictions as unknown as Record<string, unknown> & { type: string }
    );
  }

  // M6a: Async non-blocking single-ball commentary worker
  setImmediate(() => {
    void (async () => {
      try {
        const commentary = await ai.generateBallCommentary(committed.ball, commentaryMeta);
        await pool.query(
          `UPDATE balls SET commentary = $1 WHERE match_id = $2 AND seq = $3`,
          [commentary, matchId, committed.ball.seq]
        );
        await redisHub.publish(matchId, {
          type: 'commentary',
          matchId,
          seq: committed.ball.seq,
          commentary,
        });
      } catch (err) {
        console.error('[Commentary worker error]', err);
      }
    })();
  });

  // G2: Async non-blocking Innings Summary worker
  if (committed.inningsEnded !== null) {
    const endedInnings = committed.inningsEnded;
    setImmediate(() => {
      void (async () => {
        try {
          const stats = await buildGroundedMatchStats(pool, matchId, endedInnings);
          if (!stats) return;
          const highlights = await ai.generateInningsSummary(stats);
          await pool.query(
            `INSERT INTO innings_summaries (match_id, innings, highlights, stats_snapshot)
             VALUES ($1, $2, $3::jsonb, $4::jsonb)
             ON CONFLICT (match_id, innings) DO UPDATE
               SET highlights = EXCLUDED.highlights,
                   stats_snapshot = EXCLUDED.stats_snapshot,
                   created_at = NOW()`,
            [matchId, endedInnings, JSON.stringify(highlights), JSON.stringify(stats)]
          );
          await redisHub.publish(matchId, {
            type: 'innings_summary',
            matchId,
            innings: endedInnings,
            highlights,
          });
        } catch (err) {
          console.error('[Innings summary worker error]', err);
        }
      })();
    });
  }

  return committed;
}

/**
 * Cleanly resets the perpetually-live `demo` match after Innings 2 completes.
 */
export async function resetDemoMatch(pool: pg.Pool, redisHub: RedisHub): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const matchRes = await client.query(`SELECT * FROM matches WHERE id = 'demo' FOR UPDATE`);
    if (matchRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return;
    }
    const m = matchRes.rows[0];
    const teamA = String(m.team_a);
    const teamB = String(m.team_b);
    const squadA = getSquad(teamA);
    const squadB = getSquad(teamB);

    await client.query(`DELETE FROM balls WHERE match_id = 'demo'`);
    await client.query(`DELETE FROM predictions WHERE match_id = 'demo'`);
    await client.query(`DELETE FROM innings_summaries WHERE match_id = 'demo'`);

    await client.query(
      `UPDATE matches
       SET status = 'live',
           batting_team = $1,
           bowling_team = $2,
           current_innings = 1,
           last_seq = 0,
           total_runs = 0,
           total_wickets = 0,
           legal_balls = 0,
           target_runs = NULL,
           first_innings_runs = NULL,
           first_innings_wickets = NULL,
           first_innings_overs = NULL,
           striker = $3,
           non_striker = $4,
           current_bowler = $5,
           next_batter_index = 2,
           bowler_index = 0,
           result_text = NULL,
           updated_at = NOW()
       WHERE id = 'demo'`,
      [teamA, teamB, squadA.batters[0], squadA.batters[1], squadB.bowlers[0]]
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await redisHub.publish('demo', {
    type: 'match_reset',
    matchId: 'demo',
    message: 'New live demo match started!',
  });
}
