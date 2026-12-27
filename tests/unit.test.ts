import { describe, expect, it } from 'vitest';
import {
  bucketForRuns,
  bucketIndex,
  normalizeExtraType,
  pointsForPrediction,
} from '../server/dist/cricket/engine.js';
import {
  buildGroundedMatchStats,
  formatOversFromLegalBalls,
} from '../server/dist/cricket/stats.js';

function computeCrr(runs: number, legalBalls: number): string {
  if (legalBalls <= 0) return '0.00';
  return (runs / (legalBalls / 6)).toFixed(2);
}

describe('Unit Tests — Core Cricket Math, Predictions & Grounded Stats', () => {
  describe('Cricket Scoreboard & Over Math (M2)', () => {
    it('normalizes extra types and distinguishes legal vs illegal deliveries', () => {
      expect(normalizeExtraType(null)).toBeNull();
      expect(normalizeExtraType('none')).toBeNull();
      expect(normalizeExtraType('WD')).toBe('wide');
      expect(normalizeExtraType('wide')).toBe('wide');
      expect(normalizeExtraType('NB')).toBe('noball');
      expect(normalizeExtraType('no_ball')).toBe('noball');
      expect(normalizeExtraType('B')).toBe('bye');
      expect(normalizeExtraType('LB')).toBe('legbye');
      expect(normalizeExtraType('leg_bye')).toBe('legbye');

      const deliveries = [
        { extraType: null, runsBatter: 1, runsExtras: 0 },
        { extraType: 'wide', runsBatter: 0, runsExtras: 1 }, // illegal
        { extraType: 'noball', runsBatter: 4, runsExtras: 1 }, // illegal
        { extraType: 'bye', runsBatter: 0, runsExtras: 2 }, // legal
        { extraType: 'legbye', runsBatter: 0, runsExtras: 1 }, // legal
        { extraType: null, runsBatter: 0, runsExtras: 0 }, // legal
        { extraType: null, runsBatter: 2, runsExtras: 0 }, // legal
        { extraType: null, runsBatter: 1, runsExtras: 0 }, // legal (6th legal!)
      ];

      let legalBalls = 0;
      let totalRuns = 0;
      for (const d of deliveries) {
        const extra = normalizeExtraType(d.extraType);
        const isLegal = extra !== 'wide' && extra !== 'noball';
        if (isLegal) legalBalls += 1;
        totalRuns += d.runsBatter + d.runsExtras;
        if (legalBalls === 5 && isLegal) {
          expect(formatOversFromLegalBalls(legalBalls)).toBe('0.5');
        }
      }

      // 8 deliveries total, 2 illegal -> 6 legal balls -> rolls over 0.5 -> 1.0
      // Total runs: 1 + 1 + (4+1) + 2 + 1 + 0 + 2 + 1 = 13
      expect(legalBalls).toBe(6);
      expect(formatOversFromLegalBalls(legalBalls)).toBe('1.0');
      expect(totalRuns).toBe(13);
    });

    it('formats overs accurately across multi-over boundaries', () => {
      expect(formatOversFromLegalBalls(0)).toBe('0.0');
      expect(formatOversFromLegalBalls(1)).toBe('0.1');
      expect(formatOversFromLegalBalls(5)).toBe('0.5');
      expect(formatOversFromLegalBalls(6)).toBe('1.0');
      expect(formatOversFromLegalBalls(15)).toBe('2.3');
      expect(formatOversFromLegalBalls(120)).toBe('20.0');
    });

    it('calculates exact Current Run Rate (CRR) with "0.00" at 0 legal balls', () => {
      expect(computeCrr(0, 0)).toBe('0.00');
      expect(computeCrr(5, 0)).toBe('0.00'); // e.g., wides before 1st legal ball
      expect(computeCrr(12, 6)).toBe('12.00');
      expect(computeCrr(10, 8)).toBe('7.50');
      expect(computeCrr(142, 94)).toBe('9.06');
      expect(computeCrr(180, 120)).toBe('9.00');
    });
  });

  describe('Prediction Bucket & Scoring Math (M4)', () => {
    it('classifies run totals into exact buckets', () => {
      for (const r of [0, 1, 2, 3, 4, 5]) {
        expect(bucketForRuns(r)).toBe('0-5');
        expect(bucketIndex(bucketForRuns(r))).toBe(0);
      }
      for (const r of [6, 7, 8, 9, 10]) {
        expect(bucketForRuns(r)).toBe('6-10');
        expect(bucketIndex(bucketForRuns(r))).toBe(1);
      }
      for (const r of [11, 12, 18, 24, 36]) {
        expect(bucketForRuns(r)).toBe('11+');
        expect(bucketIndex(bucketForRuns(r))).toBe(2);
      }
    });

    it('awards 10 points for exact, 3 for adjacent, and 0 for 2-bucket miss', () => {
      // Actual = 3 runs ("0-5")
      expect(pointsForPrediction('0-5', 3)).toEqual({ actualBucket: '0-5', points: 10 });
      expect(pointsForPrediction('6-10', 3)).toEqual({ actualBucket: '0-5', points: 3 });
      expect(pointsForPrediction('11+', 3)).toEqual({ actualBucket: '0-5', points: 0 });

      // Actual = 8 runs ("6-10")
      expect(pointsForPrediction('0-5', 8)).toEqual({ actualBucket: '6-10', points: 3 });
      expect(pointsForPrediction('6-10', 8)).toEqual({ actualBucket: '6-10', points: 10 });
      expect(pointsForPrediction('11+', 8)).toEqual({ actualBucket: '6-10', points: 3 });

      // Actual = 14 runs ("11+")
      expect(pointsForPrediction('0-5', 14)).toEqual({ actualBucket: '11+', points: 0 });
      expect(pointsForPrediction('6-10', 14)).toEqual({ actualBucket: '11+', points: 3 });
      expect(pointsForPrediction('11+', 14)).toEqual({ actualBucket: '11+', points: 10 });
    });
  });

  describe('Grounded Stats Snapshot Builder (M6b)', () => {
    it('aggregates batter runs, balls faced, boundaries, bowler wickets, and extras with zero drift', async () => {
      const mockMatch = {
        id: 'unit-match',
        title: 'India XI vs Australia XI',
        format: 'T20',
        status: 'live',
        team_a: 'India XI',
        team_b: 'Australia XI',
        batting_team: 'India XI',
        bowling_team: 'Australia XI',
        current_innings: 1,
        target_runs: null,
        result_text: null,
        first_innings_runs: null,
        first_innings_wickets: null,
        first_innings_overs: null,
        striker: 'Virat Kohli',
        non_striker: 'Shubman Gill',
        current_bowler: 'Mitchell Starc',
      };

      const mockBalls = [
        // 0.1: Rohit hits 4
        {
          seq: 1, innings: 1, over_num: 0, ball_in_over: 1,
          batter: 'Rohit Sharma', bowler: 'Mitchell Starc',
          runs_batter: 4, runs_extras: 0, extra_type: null,
          is_legal: true, is_wicket: false, wicket_type: null,
        },
        // 0.1 (wide): 1 extra — does NOT count as ball faced by Rohit!
        {
          seq: 2, innings: 1, over_num: 0, ball_in_over: 1,
          batter: 'Rohit Sharma', bowler: 'Mitchell Starc',
          runs_batter: 0, runs_extras: 1, extra_type: 'wide',
          is_legal: false, is_wicket: false, wicket_type: null,
        },
        // 0.2: Rohit hits 6
        {
          seq: 3, innings: 1, over_num: 0, ball_in_over: 2,
          batter: 'Rohit Sharma', bowler: 'Mitchell Starc',
          runs_batter: 6, runs_extras: 0, extra_type: null,
          is_legal: true, is_wicket: false, wicket_type: null,
        },
        // 0.3 (noball): Rohit hits 1 off bat + 1 extra
        {
          seq: 4, innings: 1, over_num: 0, ball_in_over: 2,
          batter: 'Rohit Sharma', bowler: 'Mitchell Starc',
          runs_batter: 1, runs_extras: 1, extra_type: 'noball',
          is_legal: false, is_wicket: false, wicket_type: null,
        },
        // 0.3: Gill takes 2 legbyes (not charged to bowler!)
        {
          seq: 5, innings: 1, over_num: 0, ball_in_over: 3,
          batter: 'Shubman Gill', bowler: 'Mitchell Starc',
          runs_batter: 0, runs_extras: 2, extra_type: 'legbye',
          is_legal: true, is_wicket: false, wicket_type: null,
        },
        // 0.4: Gill gets bowled by Starc (bowler wicket = 1)
        {
          seq: 6, innings: 1, over_num: 0, ball_in_over: 4,
          batter: 'Shubman Gill', bowler: 'Mitchell Starc',
          runs_batter: 0, runs_extras: 0, extra_type: null,
          is_legal: true, is_wicket: true, wicket_type: 'bowled',
        },
        // 0.5: Rohit run_out (must NOT increment bowler wickets!)
        {
          seq: 7, innings: 1, over_num: 0, ball_in_over: 5,
          batter: 'Rohit Sharma', bowler: 'Mitchell Starc',
          runs_batter: 0, runs_extras: 0, extra_type: null,
          is_legal: true, is_wicket: true, wicket_type: 'run_out',
        },
        // 0.6: Kohli takes 1 bye (not charged to bowler)
        {
          seq: 8, innings: 1, over_num: 0, ball_in_over: 6,
          batter: 'Virat Kohli', bowler: 'Mitchell Starc',
          runs_batter: 0, runs_extras: 1, extra_type: 'bye',
          is_legal: true, is_wicket: false, wicket_type: null,
        },
      ];

      const mockPool = {
        query: async (sql: string) => {
          if (sql.includes('FROM matches')) return { rows: [mockMatch] };
          if (sql.includes('FROM balls')) return { rows: mockBalls };
          return { rows: [] };
        },
      } as any;

      const stats = await buildGroundedMatchStats(mockPool, 'unit-match', 1);
      expect(stats).not.toBeNull();

      // Exact team totals: 4 + 1 + 6 + 2 + 2 + 0 + 0 + 1 = 16 runs, 2 wickets, 6 legal balls (1.0 ov)
      expect(stats!.score).toEqual({
        runs: 16,
        wickets: 2,
        overs: '1.0',
        legalBalls: 6,
        runRate: 16,
      });

      // Exact boundaries
      expect(stats!.totalBoundaries).toEqual({ fours: 1, sixes: 1, total: 2 });

      // Exact extras breakdown
      expect(stats!.extras).toEqual({ total: 5, wides: 1, noBalls: 1, byes: 1, legByes: 2 });

      // Exact batter stats (wides excluded from balls faced; noball included!)
      const rohit = stats!.battingScorecard.find((b) => b.batter === 'Rohit Sharma')!;
      expect(rohit).toMatchObject({
        runs: 11,
        balls: 4, // 4, 6, noball(1), run_out — wide excluded!
        fours: 1,
        sixes: 1,
        strikeRate: 275,
        out: true,
        dismissal: 'run out',
      });

      const gill = stats!.battingScorecard.find((b) => b.batter === 'Shubman Gill')!;
      expect(gill).toMatchObject({
        runs: 0,
        balls: 2,
        out: true,
        dismissal: 'bowled b Mitchell Starc',
      });

      // Exact bowling figures (byes/legbyes excluded from runsConceded; run_out excluded from wickets!)
      const starc = stats!.bowlingFigures[0];
      expect(starc).toMatchObject({
        bowler: 'Mitchell Starc',
        overs: '1.0',
        legalBalls: 6,
        runsConceded: 13, // 4 + 1(w) + 6 + 1(bat) + 1(nb) = 13 (excludes 2lb + 1b)
        wickets: 1, // bowled only, excludes run_out
        economy: 13,
        wides: 1,
        noBalls: 1,
      });

      // Fall of wickets exact
      expect(stats!.fallOfWickets).toHaveLength(2);
      expect(stats!.fallOfWickets[0]).toMatchObject({ wicketNumber: 1, batter: 'Shubman Gill', score: '15/1' });
      expect(stats!.fallOfWickets[1]).toMatchObject({ wicketNumber: 2, batter: 'Rohit Sharma', score: '15/2' });

      // Over-by-over matches team total
      expect(stats!.overByOver).toEqual([
        { innings: 1, over: 0, runs: 16, wickets: 2, legalBalls: 6 },
      ]);
    });
  });
});
