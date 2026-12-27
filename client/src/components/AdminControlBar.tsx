import { useState } from 'react';
import { Loader2, Shield } from 'lucide-react';
import { api, ApiError } from '../api';
import { useMatchStore } from '../store/useMatchStore';

interface DeliveryPreset {
  id: string;
  label: string;
  cls: string;
  override: {
    runsBatter?: number;
    runsExtras?: number;
    extraType?: string | null;
    isWicket?: boolean;
    wicketType?: string | null;
  };
}

const PRESETS: DeliveryPreset[] = [
  {
    id: '0',
    label: '0',
    cls: 'border-slate-600/60 bg-slate-800 text-slate-200 hover:bg-slate-700',
    override: { runsBatter: 0 },
  },
  {
    id: '1',
    label: '1',
    cls: 'border-stadium-700 bg-stadium-800 text-slate-100 hover:border-emerald-400/50',
    override: { runsBatter: 1 },
  },
  {
    id: '4',
    label: '4',
    cls: 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30',
    override: { runsBatter: 4 },
  },
  {
    id: '6',
    label: '6',
    cls: 'border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30',
    override: { runsBatter: 6 },
  },
  {
    id: 'W',
    label: 'Wicket',
    cls: 'border-rose-500/50 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30',
    override: { isWicket: true, wicketType: 'caught' },
  },
  {
    id: 'WD',
    label: 'Wide',
    cls: 'border-sky-500/50 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30',
    override: { extraType: 'wide', runsExtras: 1 },
  },
];

export function AdminControlBar() {
  const user = useMatchStore((s) => s.user);
  const token = useMatchStore((s) => s.token);
  const match = useMatchStore((s) => s.match);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (user?.role !== 'admin' || !token) return null;

  const trigger = async (preset: DeliveryPreset) => {
    setError(null);
    setBusyId(preset.id);
    try {
      await api.simulateBall(match?.id ?? 'demo', token, preset.override);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to simulate delivery');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      aria-label="Admin match control bar"
      className="mx-auto max-w-2xl px-3.5 pt-2.5"
    >
      <div className="rounded-xl border border-amber-500/35 bg-gradient-to-r from-amber-500/10 via-stadium-900 to-stadium-900 px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-300">
            <Shield className="h-3.5 w-3.5" />
            <span>Admin Match Control</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                disabled={busyId !== null}
                onClick={() => void trigger(preset)}
                className={`inline-flex h-7 min-w-[34px] items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition disabled:opacity-45 ${preset.cls}`}
              >
                {busyId === preset.id ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  preset.label
                )}
              </button>
            ))}
          </div>
        </div>
        {error && (
          <p role="alert" className="mt-1.5 text-[11px] text-rose-300">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
