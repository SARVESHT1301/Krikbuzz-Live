export type UserRole = 'fan' | 'admin';

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: UserRole;
}

export type MatchPhase = 'live_ball' | 'over_break' | 'innings_break';

export interface BroadcastStatus {
  phase: MatchPhase;
  message: string | null;
  completedOver: number | null;
  nextOver: number | null;
  resumeAt: number | null;
}

export interface MatchSummary {
  id: string;
  title: string;
  format: string;
  teamA: string;
  teamB: string;
  teamAShort: string;
  teamBShort: string;
  maxOvers: number;
  status: string;
  phase?: MatchPhase;
  statusMessage?: string | null;
  completedOver?: number | null;
  nextOver?: number | null;
  resumeInMs?: number | null;
  battingTeam: string;
  bowlingTeam: string;
  currentInnings: number;
  currentOver: number;
  lastSeq: number;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  legalBalls: number;
  targetRuns: number | null;
  firstInningsRuns: number | null;
  firstInningsWickets: number | null;
  firstInningsOvers: string | null;
  striker: string;
  nonStriker: string;
  currentBowler: string;
  resultText: string | null;
  updatedAt: string;
}

export interface BallEvent {
  type?: 'ball';
  matchId: string;
  seq: number;
  innings: number;
  over: number;
  ballInOver: number;
  batter: string;
  nonStriker?: string;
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

export interface InningsSummary {
  innings: number;
  highlights: string[];
  createdAt?: string;
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PredictionRecord {
  id: number;
  matchId: string;
  userId: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  userId: number;
  name: string;
  points: number;
  predictionsCount: number;
  exactHits: number;
}

export interface ChatMessage {
  id: number;
  matchId: string;
  userId: number;
  userName: string;
  userRole: string;
  text: string;
  createdAt: string;
  optimistic?: boolean;
}

export interface AskTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
}

export interface MatchStats {
  battingScorecard: Array<{
    batter: string;
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    strikeRate: number;
    out: boolean;
    dismissal: string;
  }>;
  bowlingFigures: Array<{
    bowler: string;
    overs: string;
    runsConceded: number;
    wickets: number;
    economy: number;
  }>;
  totalBoundaries: { fours: number; sixes: number; total: number };
  extras: { total: number; wides: number; noBalls: number; byes: number; legByes: number };
}

export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';
export type ActiveTab = 'feed' | 'predict' | 'chat' | 'ask';
