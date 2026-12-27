import { Bell, BellOff, LogOut, Radio, User, WifiOff, Zap } from 'lucide-react';
import { api } from '../api';
import { useMatchStore } from '../store/useMatchStore';
import type { BallEvent } from '../types';

function pillLabel(ball: BallEvent): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return ball.runsExtras > 1 ? `WD+${ball.runsExtras - 1}` : 'WD';
  if (ball.extraType === 'noball') return ball.runsBatter > 0 ? `NB+${ball.runsBatter}` : 'NB';
  if (ball.extraType === 'bye') return `B${ball.runsExtras}`;
  if (ball.extraType === 'legbye') return `LB${ball.runsExtras}`;
  return String(ball.runsBatter);
}

function pillStyle(ball: BallEvent): string {
  if (ball.isWicket) return 'bg-rose-500/20 text-rose-300 border-rose-500/50 ring-1 ring-rose-500/30';
  if (ball.runsBatter === 6) return 'bg-amber-500/25 text-amber-200 border-amber-400/60';
  if (ball.runsBatter === 4) return 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60';
  if (ball.extraType) return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
  if (ball.runsBatter === 0) return 'bg-slate-800/80 text-slate-400 border-slate-700/70';
  return 'bg-stadium-800 text-slate-200 border-stadium-700';
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function ScoreboardHeader() {
  const match = useMatchStore((s) => s.match);
  const balls = useMatchStore((s) => s.balls);
  const stats = useMatchStore((s) => s.stats);
  const connectionState = useMatchStore((s) => s.connectionState);
  const isOffline = useMatchStore((s) => s.isOffline);
  const user = useMatchStore((s) => s.user);
  const token = useMatchStore((s) => s.token);
  const wicketAlertsEnabled = useMatchStore((s) => s.wicketAlertsEnabled);
  const setWicketAlertsEnabled = useMatchStore((s) => s.setWicketAlertsEnabled);
  const openAuthModal = useMatchStore((s) => s.openAuthModal);
  const logout = useMatchStore((s) => s.logout);

  const currentInnings = match?.currentInnings ?? 1;
  const activeOver = match?.currentOver ?? 0;

  const thisOverBalls = balls.filter(
    (b) => b.innings === currentInnings && b.over === activeOver
  );

  const strikerLine = stats?.battingScorecard.find((b) => b.batter === match?.striker);
  const nonStrikerLine = stats?.battingScorecard.find((b) => b.batter === match?.nonStriker);
  const bowlerLine = stats?.bowlingFigures.find((bw) => bw.bowler === match?.currentBowler);

  const handleToggleAlerts = async () => {
    if (wicketAlertsEnabled) {
      setWicketAlertsEnabled(false);
      return;
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'default') {
        try {
          const perm = await Notification.requestPermission();
          if (perm === 'granted') {
            setWicketAlertsEnabled(true);
            return;
          }
        } catch {
          // fall through
        }
      }
      setWicketAlertsEnabled(true);
    } else {
      setWicketAlertsEnabled(true);
    }
  };

  const handleAdminSimulate = async () => {
    if (!token || !match) return;
    try {
      await api.simulateBall(match.id, token);
    } catch {
      // errors surfaced gracefully
    }
  };

  const statusBadge = () => {
    if (isOffline || connectionState === 'offline') {
      return (
        <span
          className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-300"
          role="status"
          aria-live="polite"
        >
          <WifiOff className="h-3 w-3" /> Offline
        </span>
      );
    }
    if (connectionState === 'live') {
      return (
        <span
          className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300"
          role="status"
          aria-live="polite"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse-glow" />
          Live
        </span>
      );
    }
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-300"
        role="status"
        aria-live="polite"
      >
        <Radio className="h-3 w-3 animate-pulse" /> Reconnecting
      </span>
    );
  };

  return (
    <header className="sticky top-0 z-30 border-b border-stadium-700/80 bg-stadium-950/95 backdrop-blur-md">
      {isOffline && (
        <div
          role="alert"
          className="bg-amber-500/20 border-b border-amber-500/30 px-4 py-1.5 text-center text-xs font-medium text-amber-200"
        >
          Offline — cached scorecard shown. Live replay will resume automatically when back online.
        </div>
      )}

      <div className="mx-auto max-w-2xl px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 to-emerald-600 text-stadium-950 font-black text-sm shadow-lg shadow-emerald-500/20">
              K
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-extrabold tracking-tight text-white truncate">
                  Krikbuzz <span className="text-emerald-400">Live</span>
                </h1>
                {statusBadge()}
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {match ? `${match.teamA} vs ${match.teamB} • ${match.format}` : 'Loading match...'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {user?.role === 'admin' && (
              <button
                type="button"
                onClick={handleAdminSimulate}
                title="Simulate next ball (Admin)"
                aria-label="Simulate next delivery"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 transition"
              >
                <Zap className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Ball</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleToggleAlerts}
              aria-label={wicketAlertsEnabled ? 'Disable wicket alerts' : 'Enable wicket alerts'}
              title={wicketAlertsEnabled ? 'Wicket alerts ON' : 'Enable wicket push alerts'}
              className={`flex h-8 w-8 items-center justify-center rounded-lg border transition ${
                wicketAlertsEnabled
                  ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                  : 'border-stadium-700 bg-stadium-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              {wicketAlertsEnabled ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
            </button>

            {user ? (
              <div className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-stadium-700 bg-stadium-900 pl-1.5 pr-1">
                <span
                  aria-hidden="true"
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[9px] font-black ${
                    user.role === 'admin'
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-500/40'
                      : 'bg-emerald-500/25 text-emerald-200 border border-emerald-500/40'
                  }`}
                >
                  {getInitials(user.name)}
                </span>
                <span className="max-w-[76px] truncate text-[11px] font-semibold text-slate-100 hidden sm:inline">
                  {user.name}
                </span>
                <span
                  className={`rounded px-1 py-0.5 text-[9px] font-extrabold uppercase tracking-wider ${
                    user.role === 'admin'
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-emerald-500/20 text-emerald-300'
                  }`}
                >
                  {user.role === 'admin' ? 'ADMIN' : 'FAN'}
                </span>
                <button
                  type="button"
                  onClick={logout}
                  aria-label="Sign out"
                  title="Sign out"
                  className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[10px] font-semibold text-slate-300 hover:bg-rose-500/20 hover:text-rose-200 transition"
                >
                  <LogOut className="h-3 w-3" />
                  <span className="hidden md:inline">Sign out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-500 px-2.5 text-xs font-bold text-stadium-950 hover:bg-emerald-400 transition"
              >
                <User className="h-3.5 w-3.5" />
                Sign in
              </button>
            )}
          </div>
        </div>

        <div className="mt-2.5 rounded-xl border border-stadium-700/80 bg-gradient-to-br from-stadium-850 to-stadium-900 p-3 shadow-inner">
          <div className="flex items-end justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                <span>{match?.battingTeam ?? 'Batting'}</span>
                <span className="text-slate-500">•</span>
                <span className="text-slate-400">Inn {currentInnings}</span>
                {match?.targetRuns && (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                    Target {match.targetRuns}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex items-baseline gap-2.5">
                <span
                  className="text-3xl font-black tracking-tight text-white tabular-nums"
                  aria-label="Live score"
                >
                  {match ? `${match.runs}/${match.wickets}` : '0/0'}
                </span>
                <span className="text-sm font-semibold text-slate-300 tabular-nums">
                  ({match?.overs ?? '0.0'} ov)
                </span>
              </div>
            </div>

            <div className="text-right">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                CRR
              </div>
              <div className="text-xl font-extrabold text-emerald-300 tabular-nums">
                {match ? match.runRate.toFixed(2) : '0.00'}
              </div>
              {match?.firstInningsRuns !== null && match?.firstInningsRuns !== undefined && (
                <div className="text-[10px] text-slate-400 tabular-nums">
                  1st Inn: {match.firstInningsRuns}/{match.firstInningsWickets ?? 0}
                </div>
              )}
            </div>
          </div>

          <div className="mt-2.5 grid grid-cols-1 gap-1.5 border-t border-stadium-700/60 pt-2 text-[11px] sm:grid-cols-2">
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center justify-between gap-2 text-slate-100">
                <span className="font-semibold truncate">
                  <span className="text-emerald-400 mr-1">*</span>
                  {match?.striker ?? '—'}
                </span>
                <span className="tabular-nums text-slate-300 shrink-0">
                  {strikerLine ? `${strikerLine.runs} (${strikerLine.balls})` : '0 (0)'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-slate-400">
                <span className="truncate pl-2.5">{match?.nonStriker ?? '—'}</span>
                <span className="tabular-nums shrink-0">
                  {nonStrikerLine ? `${nonStrikerLine.runs} (${nonStrikerLine.balls})` : '0 (0)'}
                </span>
              </div>
            </div>
            <div className="flex flex-col justify-between gap-0.5 sm:border-l sm:border-stadium-700/60 sm:pl-3">
              <div className="flex items-center justify-between gap-2 text-slate-200">
                <span className="text-slate-400">Bowler</span>
                <span className="font-semibold truncate">{match?.currentBowler ?? '—'}</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-slate-400 tabular-nums">
                <span>Figures</span>
                <span className="text-slate-200">
                  {bowlerLine
                    ? `${bowlerLine.wickets}/${bowlerLine.runsConceded} (${bowlerLine.overs})`
                    : '0/0 (0.0)'}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-2.5 flex items-center gap-2 border-t border-stadium-700/60 pt-2 overflow-x-auto">
            <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Over {activeOver}
            </span>
            <div className="flex items-center gap-1.5" aria-label="This over deliveries">
              {thisOverBalls.length === 0 ? (
                <span className="text-[11px] text-slate-500 italic">Waiting for next ball…</span>
              ) : (
                thisOverBalls.map((b) => (
                  <span
                    key={b.seq}
                    title={`Seq #${b.seq}: ${b.commentary ?? `${b.batter} vs ${b.bowler}`}`}
                    className={`inline-flex h-6 min-w-[26px] items-center justify-center rounded-full border px-1.5 text-[11px] font-bold tabular-nums transition ${pillStyle(
                      b
                    )}`}
                  >
                    {pillLabel(b)}
                  </span>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
