import { useEffect, useState } from 'react';
import { Clock, Target, Trophy } from 'lucide-react';
import { useMatchStore } from '../store/useMatchStore';

export function BroadcastStatusBanner() {
  const status = useMatchStore((s) => s.broadcastStatus);
  const match = useMatchStore((s) => s.match);
  const setActiveTab = useMatchStore((s) => s.setActiveTab);

  const [remainingSec, setRemainingSec] = useState<number>(0);

  useEffect(() => {
    if (!status?.resumeAt) {
      setRemainingSec(0);
      return;
    }
    const update = () => {
      const secs = Math.max(0, Math.ceil((status.resumeAt! - Date.now()) / 1000));
      setRemainingSec(secs);
    };
    update();
    const id = window.setInterval(update, 250);
    return () => window.clearInterval(id);
  }, [status?.resumeAt]);

  if (!status) return null;

  if (status.phase === 'over_break') {
    const completed = status.completedOver ?? Math.max(0, (match?.currentOver ?? 1) - 1);
    const nextOver = status.nextOver ?? completed + 1;
    return (
      <div
        role="status"
        aria-live="polite"
        className="mx-auto max-w-2xl px-3.5 pt-2.5 animate-slide-in"
      >
        <div className="rounded-xl border border-emerald-500/45 bg-gradient-to-r from-emerald-500/15 via-stadium-850 to-stadium-900 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-300">
              <Clock className="h-3.5 w-3.5" />
              <span>End of Over {completed} • Change of Ends</span>
            </div>
            <p className="mt-0.5 text-xs text-slate-300">
              {remainingSec > 0
                ? `Next over starts in ${remainingSec}s…`
                : 'New bowler warming up…'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('predict')}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-stadium-950 hover:bg-emerald-400 transition"
          >
            <Target className="h-3.5 w-3.5" />
            Predict Over {nextOver}
          </button>
        </div>
      </div>
    );
  }

  if (status.phase === 'innings_break') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="mx-auto max-w-2xl px-3.5 pt-2.5 animate-slide-in"
      >
        <div className="rounded-xl border border-amber-400/50 bg-gradient-to-r from-amber-500/20 via-stadium-850 to-stadium-900 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Trophy className="h-4 w-4 text-amber-300 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-extrabold uppercase tracking-wider text-amber-200">
                {match?.status === 'completed' ? 'Match Result' : 'Innings Break'}
              </div>
              <p className="text-xs text-slate-200 truncate">
                {status.message ?? 'Preparing next innings…'}
              </p>
            </div>
          </div>
          {remainingSec > 0 && (
            <span className="shrink-0 rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-200 tabular-nums">
              {remainingSec}s
            </span>
          )}
        </div>
      </div>
    );
  }

  if (status.phase === 'live_ball' && status.message) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="mx-auto max-w-2xl px-3.5 pt-2 animate-slide-in"
      >
        <div className="rounded-lg border border-stadium-700/80 bg-stadium-900/90 px-3 py-1.5 text-center text-[11px] font-semibold text-amber-200/90">
          {status.message}
        </div>
      </div>
    );
  }

  return null;
}
