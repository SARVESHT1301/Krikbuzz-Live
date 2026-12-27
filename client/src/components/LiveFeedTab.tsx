import { Fragment } from 'react';
import { Sparkles, Trophy } from 'lucide-react';
import { useMatchStore } from '../store/useMatchStore';
import type { BallEvent } from '../types';

function badgeContent(ball: BallEvent): { label: string; cls: string } {
  if (ball.isWicket) {
    return {
      label: 'W',
      cls: 'bg-rose-500 text-white shadow-lg shadow-rose-500/30',
    };
  }
  if (ball.runsBatter === 6) {
    return {
      label: '6',
      cls: 'bg-amber-400 text-stadium-950 shadow-lg shadow-amber-500/25',
    };
  }
  if (ball.runsBatter === 4) {
    return {
      label: '4',
      cls: 'bg-emerald-400 text-stadium-950 shadow-lg shadow-emerald-500/25',
    };
  }
  if (ball.extraType) {
    const map: Record<string, string> = {
      wide: 'WD',
      noball: 'NB',
      bye: 'B',
      legbye: 'LB',
    };
    return {
      label: `${map[ball.extraType] ?? 'EX'}`,
      cls: 'bg-sky-500/25 text-sky-200 border border-sky-400/50',
    };
  }
  if (ball.runsBatter === 0) {
    return {
      label: '0',
      cls: 'bg-slate-800 text-slate-400 border border-slate-700',
    };
  }
  return {
    label: String(ball.runsBatter),
    cls: 'bg-stadium-700 text-slate-100 border border-emerald-500/25',
  };
}

export function LiveFeedTab() {
  const balls = useMatchStore((s) => s.balls);
  const summaries = useMatchStore((s) => s.summaries);
  const match = useMatchStore((s) => s.match);

  const orderedBalls = [...balls].sort((a, b) => b.seq - a.seq);

  // Precompute run totals per (innings, over) for authentic over-summary dividers
  const overTotals = new Map<string, { runs: number; wickets: number }>();
  for (const b of balls) {
    const key = `${b.innings}-${b.over}`;
    const prev = overTotals.get(key) ?? { runs: 0, wickets: 0 };
    overTotals.set(key, {
      runs: prev.runs + b.runsBatter + b.runsExtras,
      wickets: prev.wickets + (b.isWicket ? 1 : 0),
    });
  }

  return (
    <section aria-label="Live ball-by-ball commentary" className="space-y-3">
      {match?.resultText && (
        <div className="rounded-xl border border-amber-400/40 bg-gradient-to-r from-amber-500/20 to-emerald-500/15 p-3.5 text-center">
          <div className="flex items-center justify-center gap-2 text-amber-300 font-bold text-sm">
            <Trophy className="h-4 w-4" />
            <span>{match.resultText}</span>
          </div>
        </div>
      )}

      {summaries.map((sum) => (
        <article
          key={sum.innings}
          className="animate-slide-in rounded-xl border border-emerald-500/40 bg-gradient-to-br from-emerald-500/15 via-stadium-850 to-stadium-900 p-4 shadow-md"
        >
          <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold uppercase tracking-wider mb-2">
            <Sparkles className="h-4 w-4" />
            <span>Innings {sum.innings} AI Summary</span>
          </div>
          <ul className="space-y-1.5 text-xs text-slate-200 leading-relaxed list-disc pl-4">
            {sum.highlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </article>
      ))}

      {orderedBalls.length === 0 ? (
        <div className="rounded-xl border border-stadium-700/70 bg-stadium-900/70 p-8 text-center">
          <div className="mx-auto mb-3 h-10 w-10 rounded-full border-2 border-emerald-500/40 border-t-emerald-400 animate-spin" />
          <p className="text-sm font-semibold text-slate-200">Tuning into the live feed…</p>
          <p className="mt-1 text-xs text-slate-400">
            Deliveries arrive in real time with live broadcast commentary.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {orderedBalls.map((ball, idx) => {
            const badge = badgeContent(ball);
            const overLabel = `${ball.over}.${ball.ballInOver}`;
            const totalBallRuns = ball.runsBatter + ball.runsExtras;
            const isEndOfOverBall = ball.isLegal && ball.ballInOver === 6;
            const overStat = overTotals.get(`${ball.innings}-${ball.over}`);

            return (
              <Fragment key={ball.seq}>
                {/* Subtle Over Summary Divider on completed overs */}
                {isEndOfOverBall && overStat && (
                  <div
                    role="separator"
                    aria-label={`End of over ${ball.over}`}
                    className="flex items-center gap-2 py-1"
                  >
                    <span className="h-px flex-1 bg-stadium-700/80" />
                    <span className="rounded-full border border-emerald-500/30 bg-stadium-900 px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300 tabular-nums">
                      Over {ball.over + 1} • {overStat.runs} run{overStat.runs === 1 ? '' : 's'}
                      {overStat.wickets > 0
                        ? ` • ${overStat.wickets} wkt${overStat.wickets === 1 ? '' : 's'}`
                        : ''}{' '}
                      • Score {ball.totalRuns}/{ball.totalWickets}
                    </span>
                    <span className="h-px flex-1 bg-stadium-700/80" />
                  </div>
                )}

                <article
                  className={`rounded-xl border p-3 transition ${
                    idx === 0
                      ? 'animate-slide-in border-emerald-500/40 bg-stadium-850'
                      : 'border-stadium-700/70 bg-stadium-900/90 hover:border-stadium-700'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="flex flex-col items-center shrink-0 w-11">
                      <span className="text-[11px] font-bold text-slate-400 tabular-nums mb-1">
                        {overLabel}
                      </span>
                      <div
                        className={`flex h-9 w-9 items-center justify-center rounded-full text-xs font-black tabular-nums ${badge.cls}`}
                      >
                        {badge.label}
                      </div>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-100 truncate">
                          {ball.bowler} to {ball.batter}
                        </span>
                        <span className="shrink-0 text-[10px] font-mono text-slate-500">
                          #{ball.seq}
                        </span>
                      </div>

                      <p className="mt-1 text-[13px] leading-snug text-slate-200 transition-opacity duration-300">
                        {ball.commentary ? (
                          ball.commentary
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-emerald-400/80 italic text-xs">
                            <Sparkles className="h-3 w-3 animate-pulse" />
                            Generating live AI commentary…
                          </span>
                        )}
                      </p>

                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400 tabular-nums">
                        <span>
                          Score:{' '}
                          <strong className="text-slate-200">
                            {ball.totalRuns}/{ball.totalWickets}
                          </strong>
                        </span>
                        <span>•</span>
                        <span>{totalBallRuns} run{totalBallRuns === 1 ? '' : 's'}</span>
                        {ball.extraType && (
                          <>
                            <span>•</span>
                            <span className="uppercase text-sky-300 font-semibold">
                              {ball.extraType} (+{ball.runsExtras})
                            </span>
                          </>
                        )}
                        {ball.isWicket && ball.wicketType && (
                          <>
                            <span>•</span>
                            <span className="uppercase text-rose-300 font-semibold">
                              {ball.wicketType.replace('_', ' ')}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              </Fragment>
            );
          })}
        </div>
      )}
    </section>
  );
}
