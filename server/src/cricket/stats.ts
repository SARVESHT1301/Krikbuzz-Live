import type pg from 'pg';

export interface BattingLine {
  batter: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: string;
}

export interface BowlingLine {
  bowler: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
}

export interface FallOfWicket {
  wicketNumber: number;
  batter: string;
  score: string;
  overs: string;
  bowler: string;
  wicketType: string;
}

export interface OverTotal {
  innings: number;
  over: number;
  runs: number;
  wickets: number;
  legalBalls: number;
}

export interface ExtrasBreakdown {
  total: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
}

export interface GroundedMatchStats {
  matchId: string;
  title: string;
  format: string;
  status: string;
  teamA: string;
  teamB: string;
  battingTeam: string;
  bowlingTeam: string;
  currentInnings: number;
  targetRuns: number | null;
  resultText: string | null;
  score: {
    runs: number;
    wickets: number;
    overs: string;
    legalBalls: number;
    runRate: number;
  };
  firstInnings: {
    runs: number | null;
    wickets: number | null;
    overs: string | null;
  } | null;
  currentCrease: {
    striker: string;
    nonStriker: string;
    bowler: string;
  };
  totalBallsRecorded: number;
  totalBoundaries: {
    fours: number;
    sixes: number;
    total: number;
  };
  extras: ExtrasBreakdown;
  battingScorecard: BattingLine[];
  bowlingFigures: BowlingLine[];
  fallOfWickets: FallOfWicket[];
  overByOver: OverTotal[];
}

export function formatOversFromLegalBalls(legalBalls: number): string {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

/**
 * Builds exact, deterministic GROUNDED_MATCH_STATS strictly from PostgreSQL rows.
 * Never delegates arithmetic to the LLM.
 */
export async function buildGroundedMatchStats(
  pool: pg.Pool,
  matchId: string,
  inningsFilter?: number
): Promise<GroundedMatchStats | null> {
  const matchRes = await pool.query(`SELECT * FROM matches WHERE id = $1`, [matchId]);
  if (matchRes.rows.length === 0) return null;
  const m = matchRes.rows[0];

  const targetInnings = inningsFilter ?? Number(m.current_innings);
  const ballsRes = await pool.query(
    `SELECT * FROM balls
     WHERE match_id = $1 AND innings = $2
     ORDER BY seq ASC`,
    [matchId, targetInnings]
  );

  const battingMap = new Map<string, BattingLine>();
  const bowlingMap = new Map<string, BowlingLine>();
  const fallOfWickets: FallOfWicket[] = [];
  const overMap = new Map<string, OverTotal>();

  const extras: ExtrasBreakdown = {
    total: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
  };

  let totalRuns = 0;
  let totalWickets = 0;
  let legalBalls = 0;
  let totalFours = 0;
  let totalSixes = 0;

  const ensureBatter = (name: string): BattingLine => {
    let line = battingMap.get(name);
    if (!line) {
      line = {
        batter: name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: 'not out',
      };
      battingMap.set(name, line);
    }
    return line;
  };

  const ensureBowler = (name: string): BowlingLine => {
    let line = bowlingMap.get(name);
    if (!line) {
      line = {
        bowler: name,
        legalBalls: 0,
        overs: '0.0',
        runsConceded: 0,
        wickets: 0,
        economy: 0,
        wides: 0,
        noBalls: 0,
      };
      bowlingMap.set(name, line);
    }
    return line;
  };

  for (const row of ballsRes.rows) {
    const batterName = String(row.batter);
    const bowlerName = String(row.bowler);
    const runsBatter = Number(row.runs_batter);
    const runsExtras = Number(row.runs_extras);
    const extraType = row.extra_type ? String(row.extra_type) : null;
    const isLegal = Boolean(row.is_legal);
    const isWicket = Boolean(row.is_wicket);
    const wicketType = row.wicket_type ? String(row.wicket_type) : 'caught';
    const overNum = Number(row.over_num);
    const inningsNum = Number(row.innings);

    const b = ensureBatter(batterName);
    const bw = ensureBowler(bowlerName);

    totalRuns += runsBatter + runsExtras;
    if (isLegal) legalBalls += 1;

    // Batting stats (wides do not count as balls faced)
    b.runs += runsBatter;
    if (extraType !== 'wide') {
      b.balls += 1;
    }
    if (runsBatter === 4) {
      b.fours += 1;
      totalFours += 1;
    }
    if (runsBatter === 6) {
      b.sixes += 1;
      totalSixes += 1;
    }

    // Extras breakdown
    extras.total += runsExtras;
    if (extraType === 'wide') {
      extras.wides += runsExtras;
      bw.wides += runsExtras;
    } else if (extraType === 'noball') {
      extras.noBalls += runsExtras;
      bw.noBalls += runsExtras;
    } else if (extraType === 'bye') {
      extras.byes += runsExtras;
    } else if (extraType === 'legbye') {
      extras.legByes += runsExtras;
    }

    // Bowling stats (byes/legbyes are not charged to bowler)
    if (isLegal) bw.legalBalls += 1;
    const bowlerCharged =
      runsBatter + (extraType === 'wide' || extraType === 'noball' ? runsExtras : 0);
    bw.runsConceded += bowlerCharged;

    // Wickets
    if (isWicket) {
      totalWickets += 1;
      b.out = true;
      b.dismissal = wicketType === 'run_out' ? 'run out' : `${wicketType} b ${bowlerName}`;
      if (wicketType !== 'run_out') {
        bw.wickets += 1;
      }
      fallOfWickets.push({
        wicketNumber: totalWickets,
        batter: batterName,
        score: `${totalRuns}/${totalWickets}`,
        overs: formatOversFromLegalBalls(legalBalls),
        bowler: bowlerName,
        wicketType,
      });
    }

    // Over-by-over summary
    const oKey = `${inningsNum}-${overNum}`;
    let overEntry = overMap.get(oKey);
    if (!overEntry) {
      overEntry = { innings: inningsNum, over: overNum, runs: 0, wickets: 0, legalBalls: 0 };
      overMap.set(oKey, overEntry);
    }
    overEntry.runs += runsBatter + runsExtras;
    if (isWicket) overEntry.wickets += 1;
    if (isLegal) overEntry.legalBalls += 1;
  }

  const battingScorecard = Array.from(battingMap.values())
    .map((line) => ({
      ...line,
      strikeRate: line.balls > 0 ? Number(((line.runs / line.balls) * 100).toFixed(2)) : 0,
    }))
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls || a.batter.localeCompare(b.batter));

  const bowlingFigures = Array.from(bowlingMap.values())
    .map((line) => ({
      ...line,
      overs: formatOversFromLegalBalls(line.legalBalls),
      economy:
        line.legalBalls > 0 ? Number(((line.runsConceded / line.legalBalls) * 6).toFixed(2)) : 0,
    }))
    .sort(
      (a, b) =>
        b.wickets - a.wickets ||
        a.runsConceded - b.runsConceded ||
        a.bowler.localeCompare(b.bowler)
    );

  const overByOver = Array.from(overMap.values()).sort(
    (a, b) => a.innings - b.innings || a.over - b.over
  );

  const runRate = legalBalls > 0 ? Number(((totalRuns / legalBalls) * 6).toFixed(2)) : 0;

  // Use match team names accurately for innings 1 vs innings 2
  const battingTeam =
    inningsFilter === 1 && Number(m.current_innings) === 2
      ? String(m.bowling_team)
      : String(m.batting_team);
  const bowlingTeam =
    inningsFilter === 1 && Number(m.current_innings) === 2
      ? String(m.batting_team)
      : String(m.bowling_team);

  return {
    matchId: String(m.id),
    title: String(m.title),
    format: String(m.format),
    status: String(m.status),
    teamA: String(m.team_a),
    teamB: String(m.team_b),
    battingTeam,
    bowlingTeam,
    currentInnings: targetInnings,
    targetRuns: m.target_runs !== null && m.target_runs !== undefined ? Number(m.target_runs) : null,
    resultText: m.result_text ? String(m.result_text) : null,
    score: {
      runs: totalRuns,
      wickets: totalWickets,
      overs: formatOversFromLegalBalls(legalBalls),
      legalBalls,
      runRate,
    },
    firstInnings:
      m.first_innings_runs !== null && m.first_innings_runs !== undefined
        ? {
            runs: Number(m.first_innings_runs),
            wickets: Number(m.first_innings_wickets ?? 0),
            overs: String(m.first_innings_overs ?? '20.0'),
          }
        : null,
    currentCrease: {
      striker: String(m.striker),
      nonStriker: String(m.non_striker),
      bowler: String(m.current_bowler),
    },
    totalBallsRecorded: ballsRes.rows.length,
    totalBoundaries: {
      fours: totalFours,
      sixes: totalSixes,
      total: totalFours + totalSixes,
    },
    extras,
    battingScorecard,
    bowlingFigures,
    fallOfWickets,
    overByOver,
  };
}
