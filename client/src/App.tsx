import { useEffect } from 'react';
import { Activity, MessageSquare, Sparkles, Target, X } from 'lucide-react';
import { api, ApiError, setUnauthorizedHandler } from './api';
import { AdminControlBar } from './components/AdminControlBar';
import { AskTab } from './components/AskTab';
import { AuthModal } from './components/AuthModal';
import { BroadcastStatusBanner } from './components/BroadcastStatusBanner';
import { ChatTab } from './components/ChatTab';
import { LiveFeedTab } from './components/LiveFeedTab';
import { PredictTab } from './components/PredictTab';
import { ScoreboardHeader } from './components/ScoreboardHeader';
import { useMatchWebSocket } from './hooks/useWebSocket';
import { useMatchStore } from './store/useMatchStore';
import type { ActiveTab } from './types';

const TABS: Array<{ id: ActiveTab; label: string; icon: typeof Activity }> = [
  { id: 'feed', label: 'Live Feed', icon: Activity },
  { id: 'predict', label: 'Predict', icon: Target },
  { id: 'chat', label: 'Fan Chat', icon: MessageSquare },
  { id: 'ask', label: 'Ask AI', icon: Sparkles },
];

export default function App() {
  const matchId = useMatchStore((s) => s.matchId);
  const activeTab = useMatchStore((s) => s.activeTab);
  const setActiveTab = useMatchStore((s) => s.setActiveTab);
  const wicketToast = useMatchStore((s) => s.wicketToast);
  const clearWicketToast = useMatchStore((s) => s.clearWicketToast);
  const scoreToast = useMatchStore((s) => s.scoreToast);
  const setScoreToast = useMatchStore((s) => s.setScoreToast);

  useMatchWebSocket(matchId);

  // Register global 401 auto-logout handler and hydrate session via GET /api/auth/me on boot
  useEffect(() => {
    setUnauthorizedHandler(() => {
      useMatchStore.getState().logout();
    });

    const storedToken = useMatchStore.getState().token;
    if (storedToken) {
      api
        .me(storedToken)
        .then((res) => {
          // Ensure token wasn't cleared or swapped while awaiting
          if (useMatchStore.getState().token === storedToken) {
            useMatchStore.getState().setUser(res.user);
          }
        })
        .catch((err) => {
          if (err instanceof ApiError && err.status === 401) {
            useMatchStore.getState().logout();
          }
        });
    }

    return () => {
      setUnauthorizedHandler(null);
    };
  }, []);

  useEffect(() => {
    if (!wicketToast) return;
    const t = window.setTimeout(clearWicketToast, 5500);
    return () => clearTimeout(t);
  }, [wicketToast, clearWicketToast]);

  useEffect(() => {
    if (!scoreToast) return;
    const t = window.setTimeout(() => setScoreToast(null), 4500);
    return () => clearTimeout(t);
  }, [scoreToast, setScoreToast]);

  return (
    <div className="min-h-screen bg-stadium-950 text-slate-100 flex flex-col">
      <ScoreboardHeader />
      <BroadcastStatusBanner />
      <AdminControlBar />

      {(wicketToast || scoreToast) && (
        <div className="fixed top-20 left-1/2 z-40 w-[92%] max-w-md -translate-x-1/2 space-y-2 pointer-events-none">
          {wicketToast && (
            <div
              role="alert"
              className="pointer-events-auto flex items-center justify-between gap-2 rounded-xl border border-rose-400/60 bg-rose-600/95 px-3.5 py-2.5 text-xs font-bold text-white shadow-2xl animate-slide-in"
            >
              <span>{wicketToast}</span>
              <button
                type="button"
                onClick={clearWicketToast}
                aria-label="Dismiss wicket alert"
                className="rounded p-0.5 hover:bg-white/20"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {scoreToast && (
            <div
              role="status"
              className="pointer-events-auto flex items-center justify-between gap-2 rounded-xl border border-emerald-400/60 bg-emerald-600/95 px-3.5 py-2.5 text-xs font-bold text-white shadow-2xl animate-slide-in"
            >
              <span>{scoreToast}</span>
              <button
                type="button"
                onClick={() => setScoreToast(null)}
                aria-label="Dismiss score alert"
                className="rounded p-0.5 hover:bg-white/20"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      <main className="mx-auto w-full max-w-2xl flex-1 px-3.5 pt-3 pb-24">
        {activeTab === 'feed' && <LiveFeedTab />}
        {activeTab === 'predict' && <PredictTab />}
        {activeTab === 'chat' && <ChatTab />}
        {activeTab === 'ask' && <AskTab />}
      </main>

      <nav
        aria-label="Primary navigation"
        className="fixed bottom-0 inset-x-0 z-30 border-t border-stadium-700/80 bg-stadium-950/95 backdrop-blur-md safe-pb"
      >
        <div className="mx-auto grid max-w-2xl grid-cols-4 px-2 pt-1.5">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center gap-1 rounded-xl py-2 text-[11px] font-bold transition ${
                  active ? 'text-emerald-400 bg-emerald-500/10' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <AuthModal />
    </div>
  );
}
