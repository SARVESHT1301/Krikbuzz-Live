import { useEffect, useRef } from 'react';
import { api } from '../api';
import { useMatchStore } from '../store/useMatchStore';
import type { BallEvent, ChatMessage } from '../types';

export function useMatchWebSocket(matchId: string) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const attemptRef = useRef(0);
  const unmountedRef = useRef(false);

  const token = useMatchStore((s) => s.token);

  useEffect(() => {
    unmountedRef.current = false;

    const refreshMatchAndMeta = async () => {
      const store = useMatchStore.getState();
      try {
        const [{ match, summaries }, { leaderboard }, { messages }] = await Promise.all([
          api.getMatch(matchId),
          api.getLeaderboard(matchId),
          api.getChat(matchId),
        ]);
        if (match.lastSeq < store.lastSeq) {
          store.resetForNewDemoMatch();
        }
        store.setMatch(match);
        store.setSummaries(summaries);
        store.setLeaderboard(leaderboard);
        store.setChatMessages(messages);

        const statsRes = await api.getStats(matchId).catch(() => null);
        if (statsRes) store.setStats(statsRes.stats);

        const activeToken = useMatchStore.getState().token;
        if (activeToken) {
          const myPreds = await api.getMyPredictions(matchId, activeToken).catch(() => null);
          if (myPreds) store.setPredictions(myPreds.predictions);
        }
      } catch {
        // Offline or server briefly unreachable — keep cached state visible
      }
    };

    const connect = () => {
      if (unmountedRef.current) return;
      if (!navigator.onLine) {
        useMatchStore.getState().setOffline(true);
        return;
      }

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        return;
      }

      const since = useMatchStore.getState().lastSeq;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;

      useMatchStore
        .getState()
        .setConnectionState(attemptRef.current === 0 ? 'connecting' : 'reconnecting');

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        attemptRef.current = 0;
        useMatchStore.getState().setOffline(false);
        useMatchStore.getState().setConnectionState('live');
        void refreshMatchAndMeta();
      };

      ws.onmessage = (event) => {
        let data: any;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }
        const store = useMatchStore.getState();

        switch (data.type) {
          case 'ball':
            store.applyBall(data as BallEvent);
            if (data.isWicket || (data.isLegal && data.ballInOver === 6)) {
              void api
                .getMatch(matchId)
                .then((r) => store.setMatch(r.match))
                .catch(() => undefined);
              void api
                .getStats(matchId)
                .then((r) => store.setStats(r.stats))
                .catch(() => undefined);
            }
            break;

          case 'commentary':
            if (typeof data.seq === 'number' && typeof data.commentary === 'string') {
              store.applyCommentary(data.seq, data.commentary);
            }
            break;

          case 'chat':
            if (data.message) {
              store.addChatMessage(data.message as ChatMessage);
            }
            break;

          case 'prediction_score':
            store.setScoreToast(
              `Over ${data.over} scored (${data.actualRuns} runs • ${data.actualBucket}) — Leaderboard updated!`
            );
            void api
              .getLeaderboard(matchId)
              .then((r) => store.setLeaderboard(r.leaderboard))
              .catch(() => undefined);
            if (store.token) {
              void api
                .getMyPredictions(matchId, store.token)
                .then((r) => store.setPredictions(r.predictions))
                .catch(() => undefined);
            }
            break;

          case 'innings_summary':
            if (typeof data.innings === 'number' && Array.isArray(data.highlights)) {
              store.addInningsSummary({
                innings: data.innings,
                highlights: data.highlights,
              });
            }
            break;

          case 'match_status':
            store.setBroadcastStatus({
              phase: data.phase ?? 'live_ball',
              message: typeof data.message === 'string' ? data.message : null,
              completedOver:
                typeof data.completedOver === 'number' ? data.completedOver : null,
              nextOver: typeof data.nextOver === 'number' ? data.nextOver : null,
              resumeAt:
                typeof data.resumeInMs === 'number' && data.resumeInMs > 0
                  ? Date.now() + data.resumeInMs
                  : null,
            });
            break;

          case 'match_reset':
            store.resetForNewDemoMatch();
            store.setBroadcastStatus(null);
            void refreshMatchAndMeta();
            break;

          default:
            break;
        }
      };

      ws.onclose = () => {
        wsRef.current = null;
        if (unmountedRef.current) return;
        if (!navigator.onLine) {
          useMatchStore.getState().setOffline(true);
          return;
        }
        useMatchStore.getState().setConnectionState('reconnecting');
        const delay = Math.min(8000, 600 * Math.pow(1.5, attemptRef.current));
        attemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    const handleOnline = () => {
      useMatchStore.getState().setOffline(false);
      attemptRef.current = 0;
      connect();
    };

    const handleOffline = () => {
      useMatchStore.getState().setOffline(true);
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      wsRef.current?.close();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    void refreshMatchAndMeta();
    connect();

    return () => {
      unmountedRef.current = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [matchId, token]);
}
