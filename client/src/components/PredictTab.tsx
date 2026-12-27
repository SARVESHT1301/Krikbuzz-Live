import { useMemo, useState } from 'react';
import { Award, CheckCircle2, Lock, Target, Trophy } from 'lucide-react';
import { api, ApiError } from '../api';
import { useMatchStore } from '../store/useMatchStore';
import type { PredictionBucket } from '../types';

const BUCKETS: Array<{ value: PredictionBucket; label: string; desc: string }> = [
  { value: '0-5', label: '0–5', desc: 'Quiet over' },
  { value: '6-10', label: '6–10', desc: 'Par over' },
  { value: '11+', label: '11+', desc: 'Big over' },
];

export function PredictTab() {
  const match = useMatchStore((s) => s.match);
  const balls = useMatchStore((s) => s.balls);
  const token = useMatchStore((s) => s.token);
  const user = useMatchStore((s) => s.user);
  const predictions = useMatchStore((s) => s.predictions);
  const leaderboard = useMatchStore((s) => s.leaderboard);
  const addPrediction = useMatchStore((s) => s.addPrediction);
  const openAuthModal = useMatchStore((s) => s.openAuthModal);

  const currentInnings = match?.currentInnings ?? 1;
  const maxOvers = match?.maxOvers ?? 20;

  const activeOver = useMemo(() => {
    const inningsBalls = balls.filter((b) => b.innings === currentInnings);
    if (inningsBalls.length === 0) return -1;
    return Math.max(...inningsBalls.map((b) => b.over));
  }, [balls, currentInnings]);

  const firstOpenOver = Math.min(maxOvers - 1, activeOver + 1);
  const [selectedOver, setSelectedOver] = useState<number>(firstOpenOver);
  const [submitting, setSubmitting] = useState<PredictionBucket | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const overChoices = useMemo(() => {
    const start = Math.max(0, activeOver);
    const end = Math.min(maxOvers - 1, start + 5);
    const list: number[] = [];
    for (let o = start; o <= end; o += 1) list.push(o);
    return list;
  }, [activeOver, maxOvers]);

  const effectiveSelectedOver = selectedOver <= activeOver ? firstOpenOver : selectedOver;

  const existingPrediction = predictions.find(
    (p) => p.innings === currentInnings && p.over === effectiveSelectedOver
  );

  const handlePredict = async (bucket: PredictionBucket) => {
    setFeedback(null);
    if (!token) {
      openAuthModal('login');
      return;
    }
    if (!match) return;

    setSubmitting(bucket);
    try {
      const res = await api.submitPrediction(match.id, token, {
        innings: currentInnings,
        over: effectiveSelectedOver,
        bucket,
      });
      addPrediction(res.prediction);
      setFeedback({
        type: 'ok',
        text: `Locked "${bucket}" for Inn ${currentInnings}, Over ${effectiveSelectedOver}. Points settle after the 6th legal ball!`,
      });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not submit prediction.';
      setFeedback({ type: 'err', text: msg });
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <section aria-label="Over predictions and live leaderboard" className="space-y-4">
      <div className="rounded-xl border border-stadium-700/80 bg-stadium-900 p-4 shadow-md">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-white">Predict Over Runs</h2>
          </div>
          <span className="text-[11px] font-medium text-slate-400">
            Exact: <strong className="text-emerald-300">+10</strong> • Adjacent:{' '}
            <strong className="text-amber-300">+3</strong>
          </span>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-2" role="radiogroup" aria-label="Select over">
          {overChoices.map((ov) => {
            const isLocked = ov <= activeOver;
            const isSelected = !isLocked && ov === effectiveSelectedOver;
            const hasPred = predictions.some(
              (p) => p.innings === currentInnings && p.over === ov
            );
            return (
              <button
                key={ov}
                type="button"
                disabled={isLocked}
                onClick={() => {
                  setSelectedOver(ov);
                  setFeedback(null);
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold transition ${
                  isLocked
                    ? 'cursor-not-allowed border-stadium-700/50 bg-stadium-950/60 text-slate-600'
                    : isSelected
                    ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40'
                    : 'border-stadium-700 bg-stadium-850 text-slate-200 hover:border-emerald-500/50'
                }`}
              >
                {isLocked ? (
                  <Lock className="h-3 w-3" />
                ) : hasPred ? (
                  <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                ) : null}
                Ov {ov}
              </button>
            );
          })}
        </div>

        <p className="mt-1 text-xs text-slate-400">
          {activeOver < 0
            ? `Predicting Innings ${currentInnings}, Over ${effectiveSelectedOver} (pre-over).`
            : `Over ${activeOver} is locked (in progress). Pick an outcome for upcoming Over ${effectiveSelectedOver}.`}
        </p>

        <div className="mt-3 grid grid-cols-3 gap-2.5">
          {BUCKETS.map((b) => {
            const isChosen = existingPrediction?.bucket === b.value;
            const disabled = Boolean(existingPrediction) || submitting !== null || effectiveSelectedOver >= maxOvers;
            return (
              <button
                key={b.value}
                type="button"
                disabled={disabled}
                onClick={() => void handlePredict(b.value)}
                className={`flex flex-col items-center justify-center rounded-xl border py-3 px-2 transition ${
                  isChosen
                    ? 'border-emerald-400 bg-emerald-500/25 text-white ring-2 ring-emerald-400/40'
                    : disabled
                    ? 'border-stadium-700/50 bg-stadium-950/50 text-slate-500 cursor-not-allowed'
                    : 'border-stadium-700 bg-stadium-850 text-slate-100 hover:border-emerald-400/70 hover:bg-emerald-500/10 active:scale-[0.98]'
                }`}
              >
                <span className="text-lg font-black tabular-nums">{b.label}</span>
                <span className="text-[10px] font-medium text-slate-400 mt-0.5">
                  {submitting === b.value ? 'Saving…' : isChosen ? 'Your pick' : b.desc}
                </span>
              </button>
            );
          })}
        </div>

        {!user && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-slate-200">
            <span>Sign in to lock over predictions &amp; join live chat</span>
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="shrink-0 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-stadium-950 hover:bg-emerald-400 transition"
            >
              Sign in / Create Account
            </button>
          </div>
        )}

        {feedback && (
          <div
            role="alert"
            className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
              feedback.type === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {user && predictions.length > 0 && (
        <div className="rounded-xl border border-stadium-700/80 bg-stadium-900 p-4">
          <div className="flex items-center gap-2 mb-2.5">
            <Award className="h-4 w-4 text-amber-400" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Your Predictions
            </h3>
          </div>
          <div className="space-y-1.5">
            {predictions.slice(0, 8).map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-lg bg-stadium-850 px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-200 tabular-nums">
                    Inn {p.innings} • Ov {p.over}
                  </span>
                  <span className="rounded bg-stadium-700 px-1.5 py-0.5 font-mono text-[11px] text-emerald-300">
                    {p.bucket}
                  </span>
                </div>
                <div className="flex items-center gap-2 tabular-nums">
                  {p.points !== null ? (
                    <>
                      <span className="text-slate-400 text-[11px]">
                        {p.actualRuns} runs ({p.actualBucket})
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-bold ${
                          p.points === 10
                            ? 'bg-emerald-500/25 text-emerald-300'
                            : p.points === 3
                            ? 'bg-amber-500/25 text-amber-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        +{p.points}
                      </span>
                    </>
                  ) : (
                    <span className="text-[11px] text-slate-400 italic">Pending…</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-stadium-700/80 bg-stadium-900 p-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-bold text-white">Live Leaderboard</h3>
          </div>
          <span className="text-[11px] text-slate-400">{leaderboard.length} players</span>
        </div>

        {leaderboard.length === 0 ? (
          <p className="text-center py-6 text-xs text-slate-400">
            No predictions scored yet. Be the first to predict the next over!
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-stadium-700/60">
            <table className="w-full text-left text-xs">
              <thead className="bg-stadium-850 text-[10px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-3 py-2 w-10">#</th>
                  <th className="px-3 py-2">Fan</th>
                  <th className="px-3 py-2 text-right">Exact</th>
                  <th className="px-3 py-2 text-right">Pts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stadium-700/40">
                {leaderboard.map((entry, idx) => (
                  <tr
                    key={entry.userId}
                    className={`${
                      user?.id === entry.userId ? 'bg-emerald-500/10' : 'bg-stadium-900'
                    }`}
                  >
                    <td className="px-3 py-2.5 font-bold tabular-nums text-slate-300">
                      {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : idx + 1}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-white truncate max-w-[160px]">
                      {entry.name}
                      {user?.id === entry.userId && (
                        <span className="ml-1.5 text-[10px] text-emerald-400">(You)</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-400 tabular-nums">
                      {entry.exactHits}/{entry.predictionsCount}
                    </td>
                    <td className="px-3 py-2.5 text-right font-black text-emerald-300 tabular-nums">
                      {entry.points}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
