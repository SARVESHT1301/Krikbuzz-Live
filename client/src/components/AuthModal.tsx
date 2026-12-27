import { useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2, Shield, X } from 'lucide-react';
import { api, ApiError } from '../api';
import { useMatchStore } from '../store/useMatchStore';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AuthModal() {
  const open = useMatchStore((s) => s.authModalOpen);
  const initialMode = useMatchStore((s) => s.authModalMode);
  const setOpen = useMatchStore((s) => s.setAuthModalOpen);
  const setAuth = useMatchStore((s) => s.setAuth);

  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [touched, setTouched] = useState<{ name?: boolean; email?: boolean; password?: boolean }>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setError(null);
      setTouched({});
    }
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen]);

  if (!open) return null;

  const trimmedEmail = email.trim().toLowerCase();
  const trimmedName = name.trim();

  const nameError =
    mode === 'signup' && touched.name && trimmedName.length < 2
      ? 'Name must be at least 2 characters.'
      : null;
  const emailError =
    touched.email && !EMAIL_RE.test(trimmedEmail) ? 'Enter a valid email address.' : null;
  const passwordError =
    touched.password && password.length < (mode === 'signup' ? 6 : 1)
      ? mode === 'signup'
        ? 'Password must be at least 6 characters.'
        : 'Password is required.'
      : null;

  const handleQuickFillAdmin = () => {
    setMode('login');
    setEmail('admin@krikbuzz.live');
    setPassword('Admin@1234');
    setError(null);
    setTouched({});
  };

  const handleSwitchMode = (next: 'login' | 'signup') => {
    setMode(next);
    setError(null);
    setTouched({});
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setTouched({ name: true, email: true, password: true });

    if (!EMAIL_RE.test(trimmedEmail)) {
      setError('Please provide a valid email address');
      return;
    }
    if (mode === 'signup' && trimmedName.length < 2) {
      setError('Display name must be at least 2 characters');
      return;
    }
    if (password.length < (mode === 'signup' ? 6 : 1)) {
      setError(
        mode === 'signup'
          ? 'Password must be at least 6 characters'
          : 'Email and password are required'
      );
      return;
    }

    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(trimmedEmail, password)
          : await api.signup(trimmedEmail, password, trimmedName);
      setAuth(res.token, res.user);
      setEmail('');
      setPassword('');
      setName('');
      setShowPassword(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="w-full max-w-sm rounded-2xl border border-stadium-700 bg-stadium-900 p-5 shadow-2xl animate-slide-in">
        <div className="flex items-center justify-between mb-4">
          <h2 id="auth-modal-title" className="text-base font-bold text-white">
            {mode === 'login' ? 'Sign in to Krikbuzz Live' : 'Create a fan account'}
          </h2>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close sign in dialog"
            className="rounded-lg p-1 text-slate-400 hover:bg-stadium-800 hover:text-white transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Sign In / Create Account Tabs */}
        <div className="mb-4 grid grid-cols-2 rounded-xl bg-stadium-950 p-1" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            onClick={() => handleSwitchMode('login')}
            className={`rounded-lg py-1.5 text-xs font-bold transition ${
              mode === 'login'
                ? 'bg-emerald-500 text-stadium-950 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            onClick={() => handleSwitchMode('signup')}
            className={`rounded-lg py-1.5 text-xs font-bold transition ${
              mode === 'signup'
                ? 'bg-emerald-500 text-stadium-950 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-3">
          {mode === 'signup' && (
            <div>
              <label
                htmlFor="auth-name"
                className="block text-[11px] font-semibold text-slate-300 mb-1"
              >
                Display Name
              </label>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                required
                minLength={2}
                value={name}
                onBlur={() => setTouched((t) => ({ ...t, name: true }))}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Rohit Fan"
                aria-invalid={Boolean(nameError)}
                className={`w-full rounded-xl border bg-stadium-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none transition ${
                  nameError
                    ? 'border-rose-500/70 focus:border-rose-400'
                    : 'border-stadium-700 focus:border-emerald-400'
                }`}
              />
              {nameError && <p className="mt-1 text-[11px] text-rose-300">{nameError}</p>}
            </div>
          )}

          <div>
            <label
              htmlFor="auth-email"
              className="block text-[11px] font-semibold text-slate-300 mb-1"
            >
              Email Address
            </label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onBlur={() => setTouched((t) => ({ ...t, email: true }))}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@krikbuzz.live"
              aria-invalid={Boolean(emailError)}
              className={`w-full rounded-xl border bg-stadium-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none transition ${
                emailError
                  ? 'border-rose-500/70 focus:border-rose-400'
                  : 'border-stadium-700 focus:border-emerald-400'
              }`}
            />
            {emailError && <p className="mt-1 text-[11px] text-rose-300">{emailError}</p>}
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="block text-[11px] font-semibold text-slate-300 mb-1"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
                minLength={mode === 'signup' ? 6 : 1}
                value={password}
                onBlur={() => setTouched((t) => ({ ...t, password: true }))}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'Min 6 characters' : 'Enter password'}
                aria-invalid={Boolean(passwordError)}
                className={`w-full rounded-xl border bg-stadium-950 pl-3 pr-10 py-2 text-sm text-white placeholder-slate-500 focus:outline-none transition ${
                  passwordError
                    ? 'border-rose-500/70 focus:border-rose-400'
                    : 'border-stadium-700 focus:border-emerald-400'
                }`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-200 transition"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {passwordError && <p className="mt-1 text-[11px] text-rose-300">{passwordError}</p>}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-medium text-rose-200"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 py-2.5 text-sm font-bold text-stadium-950 hover:bg-emerald-400 disabled:opacity-50 transition"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {loading
              ? mode === 'login'
                ? 'Signing in…'
                : 'Creating account…'
              : mode === 'login'
              ? 'Sign In'
              : 'Create Account'}
          </button>
        </form>

        {/* One-Click Demo Admin Quick-Fill Helper */}
        <div className="mt-4 border-t border-stadium-700/70 pt-3">
          <button
            type="button"
            onClick={handleQuickFillAdmin}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 transition"
          >
            <Shield className="h-3.5 w-3.5" />
            Demo Admin Quick-Fill
          </button>
          <p className="mt-1.5 text-center text-[10px] text-slate-500">
            <code className="text-slate-400">admin@krikbuzz.live</code> /{' '}
            <code className="text-slate-400">Admin@1234</code>
          </p>
        </div>
      </div>
    </div>
  );
}
