import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Sparkles } from 'lucide-react';
import { api } from '../api';
import { useVoiceInput } from '../hooks/useVoiceInput';
import { useMatchStore } from '../store/useMatchStore';

const QUICK_PROMPTS = [
  'Who is the top scorer?',
  'Best bowling figures?',
  'How many boundaries so far?',
  'What is the extras breakdown?',
];

export function AskTab() {
  const match = useMatchStore((s) => s.match);
  const askHistory = useMatchStore((s) => s.askHistory);
  const addAskTurn = useMatchStore((s) => s.addAskTurn);

  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [askHistory.length, loading]);

  const submitQuestion = useCallback(
    async (raw: string) => {
      const q = raw.trim();
      if (!q || !match || loading) return;

      addAskTurn({
        id: `u-${Date.now()}`,
        role: 'user',
        text: q,
        timestamp: new Date().toISOString(),
      });
      setQuestion('');
      setLoading(true);

      try {
        const res = await api.askMatch(match.id, q);
        addAskTurn({
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.answer,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        addAskTurn({
          id: `e-${Date.now()}`,
          role: 'assistant',
          text:
            err instanceof Error
              ? `Could not reach Ask the Match: ${err.message}`
              : 'Unable to fetch grounded answer right now.',
          timestamp: new Date().toISOString(),
        });
      } finally {
        setLoading(false);
      }
    },
    [addAskTurn, loading, match]
  );

  const handleVoiceTranscript = useCallback(
    (transcript: string) => {
      setQuestion(transcript);
      void submitQuestion(transcript);
    },
    [submitQuestion]
  );

  const voice = useVoiceInput(handleVoiceTranscript);

  return (
    <section
      aria-label="Ask the Match grounded AI"
      className="flex flex-col h-[calc(100vh-310px)] min-h-[380px] rounded-xl border border-stadium-700/80 bg-stadium-900 overflow-hidden"
    >
      <div className="flex items-center justify-between border-b border-stadium-700/70 bg-stadium-850 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-400" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Ask the Match
          </h2>
        </div>
        <span className="text-[10px] font-medium text-emerald-400">
          100% SQL-Grounded • Anti-Hallucination
        </span>
      </div>

      {/* Quick Prompts */}
      <div className="flex gap-1.5 overflow-x-auto border-b border-stadium-700/50 bg-stadium-900/90 px-3 py-2">
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={loading}
            onClick={() => void submitQuestion(prompt)}
            className="shrink-0 rounded-full border border-stadium-700 bg-stadium-850 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-emerald-400/60 hover:text-emerald-200 transition disabled:opacity-40"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Conversation */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {askHistory.map((turn) => (
          <div
            key={turn.id}
            className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed ${
                turn.role === 'user'
                  ? 'bg-emerald-500/25 border border-emerald-500/40 text-emerald-50'
                  : 'bg-stadium-850 border border-stadium-700 text-slate-100'
              }`}
            >
              {turn.role === 'assistant' && (
                <div className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                  <Sparkles className="h-3 w-3" /> Krikbuzz AI
                </div>
              )}
              {turn.text}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-start">
            <div className="rounded-2xl border border-stadium-700 bg-stadium-850 px-3.5 py-2.5 text-xs text-slate-400 italic">
              Checking live match statistics…
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {voice.error && (
        <div className="mx-3 mb-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-[11px] text-amber-200">
          {voice.error}
        </div>
      )}

      {/* Input Row with Voice Button */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(question);
        }}
        className="flex items-center gap-2 border-t border-stadium-700/70 bg-stadium-850 p-2.5"
      >
        <button
          type="button"
          onClick={voice.toggle}
          aria-label={voice.listening ? 'Stop voice input' : 'Ask with voice'}
          title={voice.isSupported ? 'Voice input (Web Speech API)' : 'Voice input unsupported'}
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition ${
            voice.listening
              ? 'border-rose-400 bg-rose-500/25 text-rose-200 animate-pulse'
              : 'border-stadium-700 bg-stadium-950 text-slate-300 hover:border-emerald-400/60 hover:text-emerald-300'
          }`}
        >
          {voice.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>

        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, batters, bowlers, extras…"
          aria-label="Ask the match a question"
          className="flex-1 rounded-xl border border-stadium-700 bg-stadium-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
        />

        <button
          type="submit"
          disabled={loading || !question.trim()}
          aria-label="Submit question"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-stadium-950 hover:bg-emerald-400 disabled:opacity-40 transition"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </section>
  );
}
