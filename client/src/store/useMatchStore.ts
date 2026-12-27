import { create } from 'zustand';
import type {
  ActiveTab,
  AskTurn,
  AuthUser,
  BallEvent,
  BroadcastStatus,
  ChatMessage,
  ConnectionState,
  InningsSummary,
  LeaderboardEntry,
  MatchStats,
  MatchSummary,
  PredictionRecord,
} from '../types';

const AUTH_KEY = 'krikbuzz_auth_v1';
const CACHE_KEY = 'krikbuzz_match_cache_v1';
const NOTIFY_KEY = 'krikbuzz_wicket_alerts_v1';

interface CachedMatchSnapshot {
  matchId: string;
  match: MatchSummary | null;
  balls: BallEvent[];
  lastSeq: number;
  cachedAt: string;
}

function loadAuth(): { token: string | null; user: AuthUser | null } {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return { token: null, user: null };
    const parsed = JSON.parse(raw);
    return { token: parsed.token ?? null, user: parsed.user ?? null };
  } catch {
    return { token: null, user: null };
  }
}

function loadCache(): CachedMatchSnapshot | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CachedMatchSnapshot;
  } catch {
    return null;
  }
}

function saveCache(matchId: string, match: MatchSummary | null, balls: BallEvent[], lastSeq: number) {
  try {
    const snapshot: CachedMatchSnapshot = {
      matchId,
      match,
      balls: balls.slice(-50),
      lastSeq,
      cachedAt: new Date().toISOString(),
    };
    localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore storage quota errors
  }
}

function loadAlertsPref(): boolean {
  try {
    return localStorage.getItem(NOTIFY_KEY) === 'true';
  } catch {
    return false;
  }
}

const initialAuth = loadAuth();
const initialCache = loadCache();

interface MatchStore {
  matchId: string;
  activeTab: ActiveTab;
  connectionState: ConnectionState;
  isOffline: boolean;
  authModalOpen: boolean;
  authModalMode: 'login' | 'signup';
  token: string | null;
  user: AuthUser | null;

  match: MatchSummary | null;
  broadcastStatus: BroadcastStatus | null;
  balls: BallEvent[];
  lastSeq: number;
  summaries: InningsSummary[];
  stats: MatchStats | null;

  predictions: PredictionRecord[];
  leaderboard: LeaderboardEntry[];
  chatMessages: ChatMessage[];
  askHistory: AskTurn[];

  wicketAlertsEnabled: boolean;
  wicketToast: string | null;
  scoreToast: string | null;

  setActiveTab: (tab: ActiveTab) => void;
  setConnectionState: (state: ConnectionState) => void;
  setOffline: (offline: boolean) => void;
  setAuthModalOpen: (open: boolean) => void;
  openAuthModal: (mode?: 'login' | 'signup') => void;
  setAuth: (token: string, user: AuthUser) => void;
  setUser: (user: AuthUser) => void;
  logout: () => void;

  setMatch: (match: MatchSummary) => void;
  setBroadcastStatus: (status: BroadcastStatus | null) => void;
  setStats: (stats: MatchStats) => void;
  setSummaries: (summaries: InningsSummary[]) => void;
  addInningsSummary: (summary: InningsSummary) => void;
  mergeBalls: (incoming: BallEvent[]) => void;
  applyBall: (ball: BallEvent) => void;
  applyCommentary: (seq: number, commentary: string) => void;
  resetForNewDemoMatch: () => void;

  setPredictions: (predictions: PredictionRecord[]) => void;
  addPrediction: (prediction: PredictionRecord) => void;
  setLeaderboard: (leaderboard: LeaderboardEntry[]) => void;

  setChatMessages: (messages: ChatMessage[]) => void;
  addChatMessage: (message: ChatMessage) => void;
  removeOptimisticChat: (tempId: number) => void;

  addAskTurn: (turn: AskTurn) => void;
  setWicketAlertsEnabled: (enabled: boolean) => void;
  clearWicketToast: () => void;
  setScoreToast: (toast: string | null) => void;
}

export const useMatchStore = create<MatchStore>((set, get) => ({
  matchId: 'demo',
  activeTab: 'feed',
  connectionState: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'connecting',
  isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  authModalOpen: false,
  authModalMode: 'login',
  token: initialAuth.token,
  user: initialAuth.user,

  match: initialCache?.matchId === 'demo' ? initialCache.match : null,
  broadcastStatus: null,
  balls: initialCache?.matchId === 'demo' ? initialCache.balls : [],
  lastSeq: initialCache?.matchId === 'demo' ? initialCache.lastSeq : 0,
  summaries: [],
  stats: null,

  predictions: [],
  leaderboard: [],
  chatMessages: [],
  askHistory: [
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Ask me anything grounded in live match stats — top scorer, bowling figures, boundaries, extras, or fall of wickets.',
      timestamp: new Date().toISOString(),
    },
  ],

  wicketAlertsEnabled: loadAlertsPref(),
  wicketToast: null,
  scoreToast: null,

  setActiveTab: (activeTab) => set({ activeTab }),
  setConnectionState: (connectionState) => set({ connectionState }),
  setOffline: (isOffline) =>
    set({ isOffline, connectionState: isOffline ? 'offline' : get().connectionState }),
  setAuthModalOpen: (authModalOpen) => set({ authModalOpen }),
  openAuthModal: (mode = 'login') => set({ authModalOpen: true, authModalMode: mode }),

  setAuth: (token, user) => {
    try {
      localStorage.setItem(AUTH_KEY, JSON.stringify({ token, user }));
    } catch {
      // ignore
    }
    set({ token, user, authModalOpen: false });
  },

  setUser: (user) => {
    const token = get().token;
    if (token) {
      try {
        localStorage.setItem(AUTH_KEY, JSON.stringify({ token, user }));
      } catch {
        // ignore
      }
    }
    set({ user });
  },

  logout: () => {
    try {
      localStorage.removeItem(AUTH_KEY);
    } catch {
      // ignore
    }
    set({ token: null, user: null, predictions: [] });
  },

  setMatch: (match) => {
    saveCache(match.id, match, get().balls, Math.max(get().lastSeq, match.lastSeq));
    const status: BroadcastStatus | null = match.phase
      ? {
          phase: match.phase,
          message: match.statusMessage ?? null,
          completedOver: match.completedOver ?? null,
          nextOver: match.nextOver ?? null,
          resumeAt:
            match.resumeInMs !== null && match.resumeInMs !== undefined
              ? Date.now() + match.resumeInMs
              : null,
        }
      : get().broadcastStatus;
    set({ match, broadcastStatus: status });
  },

  setBroadcastStatus: (broadcastStatus) => set({ broadcastStatus }),

  setStats: (stats) => set({ stats }),
  setSummaries: (summaries) => set({ summaries }),
  addInningsSummary: (summary) =>
    set((state) => {
      const filtered = state.summaries.filter((s) => s.innings !== summary.innings);
      return { summaries: [...filtered, summary].sort((a, b) => a.innings - b.innings) };
    }),

  mergeBalls: (incoming) => {
    if (incoming.length === 0) return;
    set((state) => {
      const map = new Map<number, BallEvent>();
      for (const b of state.balls) map.set(b.seq, b);
      for (const b of incoming) {
        const existing = map.get(b.seq);
        map.set(b.seq, existing ? { ...existing, ...b, commentary: b.commentary ?? existing.commentary } : b);
      }
      const sorted = Array.from(map.values()).sort((a, b) => a.seq - b.seq);
      const trimmed = sorted.slice(-120);
      const lastSeq = sorted.length > 0 ? sorted[sorted.length - 1].seq : state.lastSeq;
      saveCache(state.matchId, state.match, trimmed, lastSeq);
      return { balls: trimmed, lastSeq };
    });
  },

  applyBall: (ball) => {
    const prevLastSeq = get().lastSeq;
    const isBrandNew = ball.seq > prevLastSeq;
    set((state) => {
      const map = new Map<number, BallEvent>();
      for (const b of state.balls) map.set(b.seq, b);
      const existing = map.get(ball.seq);
      map.set(
        ball.seq,
        existing ? { ...existing, ...ball, commentary: ball.commentary ?? existing.commentary } : ball
      );
      const sorted = Array.from(map.values()).sort((a, b) => a.seq - b.seq);
      const trimmed = sorted.slice(-120);
      const lastSeq = sorted.length > 0 ? sorted[sorted.length - 1].seq : state.lastSeq;

      const updatedMatch: MatchSummary | null = state.match
        ? {
            ...state.match,
            runs: ball.totalRuns,
            wickets: ball.totalWickets,
            overs: ball.overs,
            runRate: ball.runRate,
            currentInnings: ball.innings,
            currentOver: ball.over,
            lastSeq: Math.max(state.match.lastSeq, ball.seq),
            striker: ball.batter,
            nonStriker: ball.nonStriker || state.match.nonStriker,
            currentBowler: ball.bowler,
          }
        : null;

      saveCache(state.matchId, updatedMatch, trimmed, lastSeq);

      let wicketToast = state.wicketToast;
      if (isBrandNew && ball.isWicket) {
        wicketToast = `WICKET! ${ball.batter} out (${ball.wicketType ?? 'caught'}) b ${ball.bowler} — ${ball.totalRuns}/${ball.totalWickets}`;
      }

      return {
        balls: trimmed,
        lastSeq,
        match: updatedMatch,
        wicketToast,
      };
    });

    if (isBrandNew && ball.isWicket && get().wicketAlertsEnabled) {
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification('WICKET! — Krikbuzz Live', {
            body: `${ball.batter} out (${ball.wicketType ?? 'caught'}) b ${ball.bowler}. Score: ${ball.totalRuns}/${ball.totalWickets} (${ball.overs})`,
            icon: '/icon.svg',
            tag: `wicket-${ball.matchId}-${ball.seq}`,
          });
        } catch {
          // ignore notification errors on restricted environments
        }
      }
    }
  },

  applyCommentary: (seq, commentary) =>
    set((state) => {
      const updated = state.balls.map((b) => (b.seq === seq ? { ...b, commentary } : b));
      saveCache(state.matchId, state.match, updated, state.lastSeq);
      return { balls: updated };
    }),

  resetForNewDemoMatch: () => {
    saveCache('demo', get().match, [], 0);
    set({ balls: [], lastSeq: 0, summaries: [], predictions: [], leaderboard: [] });
  },

  setPredictions: (predictions) => set({ predictions }),
  addPrediction: (prediction) =>
    set((state) => ({
      predictions: [
        prediction,
        ...state.predictions.filter(
          (p) => !(p.innings === prediction.innings && p.over === prediction.over)
        ),
      ],
    })),
  setLeaderboard: (leaderboard) => set({ leaderboard }),

  setChatMessages: (chatMessages) => set({ chatMessages }),
  addChatMessage: (message) =>
    set((state) => {
      const cleaned = state.chatMessages.filter(
        (m) =>
          m.id !== message.id &&
          !(m.optimistic && m.userId === message.userId && m.text === message.text)
      );
      return { chatMessages: [...cleaned, message].slice(-200) };
    }),
  removeOptimisticChat: (tempId) =>
    set((state) => ({ chatMessages: state.chatMessages.filter((m) => m.id !== tempId) })),

  addAskTurn: (turn) => set((state) => ({ askHistory: [...state.askHistory, turn] })),
  setWicketAlertsEnabled: (enabled) => {
    try {
      localStorage.setItem(NOTIFY_KEY, String(enabled));
    } catch {
      // ignore
    }
    set({ wicketAlertsEnabled: enabled });
  },
  clearWicketToast: () => set({ wicketToast: null }),
  setScoreToast: (scoreToast) => set({ scoreToast }),
}));
