import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Send, ShieldAlert } from 'lucide-react';
import { api, ApiError } from '../api';
import { useMatchStore } from '../store/useMatchStore';

export function ChatTab() {
  const match = useMatchStore((s) => s.match);
  const messages = useMatchStore((s) => s.chatMessages);
  const user = useMatchStore((s) => s.user);
  const token = useMatchStore((s) => s.token);
  const addChatMessage = useMatchStore((s) => s.addChatMessage);
  const removeOptimisticChat = useMatchStore((s) => s.removeOptimisticChat);
  const openAuthModal = useMatchStore((s) => s.openAuthModal);

  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{ kind: '429' | '422' | 'other'; text: string } | null>(
    null
  );
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);

    if (!token || !user) {
      openAuthModal('login');
      return;
    }
    const clean = text.trim();
    if (!clean || !match) return;

    const tempId = -Date.now();
    addChatMessage({
      id: tempId,
      matchId: match.id,
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      text: clean,
      createdAt: new Date().toISOString(),
      optimistic: true,
    });
    setText('');
    setSending(true);

    try {
      const res = await api.sendChat(match.id, token, clean);
      addChatMessage(res.message);
    } catch (err) {
      removeOptimisticChat(tempId);
      setText(clean);
      if (err instanceof ApiError && err.status === 429) {
        setErrorBanner({
          kind: '429',
          text: 'Rate limited (429): Max 5 messages per 10 seconds. Please slow down briefly.',
        });
      } else if (err instanceof ApiError && err.status === 422) {
        setErrorBanner({
          kind: '422',
          text: `Blocked by AI moderation (422): ${err.reason ?? err.message}`,
        });
      } else {
        setErrorBanner({
          kind: 'other',
          text: err instanceof Error ? err.message : 'Failed to send message.',
        });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      aria-label="Live fan chat"
      className="flex flex-col h-[calc(100vh-310px)] min-h-[380px] rounded-xl border border-stadium-700/80 bg-stadium-900 overflow-hidden"
    >
      <div className="flex items-center justify-between border-b border-stadium-700/70 bg-stadium-850 px-3.5 py-2.5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
          Stadium Fan Chat
        </h2>
        <span className="text-[10px] font-medium text-emerald-400">
          AI Moderated • 5 msg / 10s
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {messages.length === 0 ? (
          <p className="py-12 text-center text-xs text-slate-500">
            No messages yet. Kick off the match chat!
          </p>
        ) : (
          messages.map((m) => {
            const mine = user?.id === m.userId;
            return (
              <div
                key={m.id}
                className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-1.5 text-[10px] text-slate-400 mb-0.5 px-1">
                  <span className="font-semibold text-slate-300">{m.userName}</span>
                  {m.userRole === 'admin' && (
                    <span className="rounded bg-amber-500/20 px-1 text-[9px] font-bold text-amber-300 uppercase">
                      Admin
                    </span>
                  )}
                  <span className="tabular-nums">
                    {new Date(m.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-[13px] leading-snug break-words ${
                    mine
                      ? 'bg-emerald-500/25 border border-emerald-500/40 text-emerald-50'
                      : 'bg-stadium-800 border border-stadium-700 text-slate-100'
                  } ${m.optimistic ? 'opacity-65' : ''}`}
                >
                  {m.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {!user && (
        <div className="mx-3 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-slate-200">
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

      {errorBanner && (
        <div
          role="alert"
          className={`mx-3 mb-2 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
            errorBanner.kind === '422'
              ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
              : 'border-amber-500/50 bg-amber-500/15 text-amber-200'
          }`}
        >
          {errorBanner.kind === '422' ? (
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span>{errorBanner.text}</span>
        </div>
      )}

      <form
        onSubmit={(e) => void handleSend(e)}
        className="flex items-center gap-2 border-t border-stadium-700/70 bg-stadium-850 p-2.5"
      >
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'Cheer on your team…' : 'Sign in to join fan chat…'}
          maxLength={500}
          aria-label="Chat message"
          className="flex-1 rounded-xl border border-stadium-700 bg-stadium-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={sending || (Boolean(user) && !text.trim())}
          aria-label="Send message"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-stadium-950 hover:bg-emerald-400 disabled:opacity-40 transition"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </section>
  );
}
