import { API_BASE_URL } from './config';
import type {
  AuthUser,
  BallEvent,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchStats,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
} from './types';

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly reason?: string
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const url = `${API_BASE_URL}${path}`;
  const res = await fetch(url, { ...options, headers });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    if (res.status === 401 && token && unauthorizedHandler) {
      unauthorizedHandler();
    }
    const message = data?.error ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, message, data?.reason);
  }
  return data as T;
}

export const api = {
  signup(email: string, password: string, name: string) {
    return request<{ token: string; user: AuthUser }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    });
  },
  login(email: string, password: string) {
    return request<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },
  me(token: string) {
    return request<{ user: AuthUser }>('/api/auth/me', {}, token);
  },
  getMatches() {
    return request<{ matches: MatchSummary[] }>('/api/matches');
  },
  getMatch(matchId: string) {
    return request<{ match: MatchSummary; summaries: InningsSummary[] }>(
      `/api/matches/${encodeURIComponent(matchId)}`
    );
  },
  getBalls(matchId: string, since = 0) {
    return request<{ balls: BallEvent[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`
    );
  },
  getStats(matchId: string) {
    return request<{ stats: MatchStats }>(`/api/matches/${encodeURIComponent(matchId)}/stats`);
  },
  simulateBall(
    matchId: string,
    token: string,
    override?: {
      runsBatter?: number;
      runsExtras?: number;
      extraType?: string | null;
      isWicket?: boolean;
      wicketType?: string | null;
    }
  ) {
    return request<{ ball: BallEvent }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      {
        method: 'POST',
        body: JSON.stringify(override ?? {}),
      },
      token
    );
  },
  submitPrediction(
    matchId: string,
    token: string,
    payload: { innings: number; over: number; bucket: PredictionBucket }
  ) {
    return request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      token
    );
  },
  getMyPredictions(matchId: string, token: string) {
    return request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      {},
      token
    );
  },
  getLeaderboard(matchId: string) {
    return request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    );
  },
  getChat(matchId: string) {
    return request<{ messages: ChatMessage[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`
    );
  },
  sendChat(matchId: string, token: string, text: string) {
    return request<{ message: ChatMessage }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      },
      token
    );
  },
  askMatch(matchId: string, question: string) {
    return request<{ answer: string }>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    });
  },
};
