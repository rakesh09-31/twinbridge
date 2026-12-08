import { useState, type FormEvent } from 'react';
import { Check, Copy, Loader2, Send, Sparkles } from 'lucide-react';
import type { FreelancerAiMessage } from '../../types/freelancerAi';

const QUICK_PROMPTS = [
  'Analyze the confirmed requirements for this project.',
  'What technical information is missing?',
  'Suggest a suitable tech stack and implementation approach.',
  'Identify potential technical risks and requirement conflicts.',
];

interface FreelancerAIChatProps {
  messages: FreelancerAiMessage[];
  sending: boolean;
  loading: boolean;
  onSend: (text: string) => Promise<void>;
  streamMode?: boolean;
  onToggleStreamMode?: () => void;
  disabled?: boolean;
}

export function FreelancerAIChat({
  messages,
  sending,
  loading,
  onSend,
  streamMode = false,
  onToggleStreamMode,
  disabled = false,
}: FreelancerAIChatProps) {
  const [input, setInput] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending || disabled) return;
    setInput('');
    await onSend(text);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="flex flex-col rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
      <div className="flex flex-wrap gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={sending || disabled}
            onClick={() => void onSend(q)}
            className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-3 py-1 text-[11px] font-medium text-sky-800 hover:bg-sky-100 disabled:opacity-50 dark:bg-sky-950/50 dark:text-sky-200"
          >
            <Sparkles className="h-3 w-3" />
            {q}
          </button>
        ))}
      </div>

      <div className="my-4 flex-1 space-y-3 overflow-y-auto" style={{ maxHeight: '440px' }}>
        {loading ? (
          <div className="flex items-center gap-2 py-8 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading Freelancer AI Assistant...
          </div>
        ) : messages.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Ask your Freelancer AI Assistant to analyze requirements, break down tasks, detect missing details, or prepare client questions.
          </p>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`rounded-xl p-3.5 text-xs ${
                m.sender_role === 'freelancer'
                  ? 'ml-8 bg-[#0F294A] text-white'
                  : 'mr-8 border border-sky-200 bg-sky-50/50 text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'
              }`}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] opacity-80">
                <div className="flex items-center gap-2">
                  <span className="font-bold">
                    {m.sender_role === 'freelancer' ? 'You (Freelancer)' : 'Freelancer AI Assistant'}
                  </span>
                  {m.sender_role === 'freelancer_ai_assistant' && m.metadata?.is_discovery_question && (
                    <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[9px] font-semibold text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                      Discovery Question
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {m.sender_role === 'freelancer_ai_assistant' && (
                    <button
                      type="button"
                      onClick={() => void handleCopy(m.id, m.content)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-sky-100 dark:hover:bg-slate-800"
                      title="Copy response"
                    >
                      {copiedId === m.id ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                      {copiedId === m.id ? 'Copied' : 'Copy'}
                    </button>
                  )}
                  <span>{new Date(m.created_at).toLocaleTimeString()}</span>
                </div>
              </div>

              <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>

              {m.sender_role === 'freelancer_ai_assistant' && m.metadata && (
                <div className="mt-2.5 space-y-1.5 border-t border-sky-200/70 pt-2 text-[10px] text-slate-600 dark:border-slate-800 dark:text-slate-300">
                  <div className="flex flex-wrap items-center gap-2">
                    {m.metadata.intent && (
                      <span className="rounded bg-sky-100 px-1.5 py-0.5 font-semibold text-sky-800 dark:bg-sky-950 dark:text-sky-200">
                        {m.metadata.intent.replace(/_/g, ' ')}
                      </span>
                    )}
                    {typeof m.metadata.confidence === 'number' && (
                      <span>Est. confidence: {Math.round(m.metadata.confidence * 100)}%</span>
                    )}
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      AI Recommendation (Not Client-Approved)
                    </span>
                  </div>

                  {m.metadata.missing_information && m.metadata.missing_information.length > 0 && (
                    <p>
                      <span className="font-semibold">Missing Info:</span> {m.metadata.missing_information.join('; ')}
                    </p>
                  )}
                  {m.metadata.technical_risks && m.metadata.technical_risks.length > 0 && (
                    <p>
                      <span className="font-semibold">Technical Risks:</span> {m.metadata.technical_risks.join('; ')}
                    </p>
                  )}
                  {m.metadata.requires_human_action && (
                    <p className="font-semibold text-amber-700 dark:text-amber-300">
                      Human confirmation required{m.metadata.action_reason ? `: ${m.metadata.action_reason}` : '.'}
                    </p>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="flex gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
        {onToggleStreamMode && (
          <button
            type="button"
            onClick={onToggleStreamMode}
            className={`rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition ${
              streamMode
                ? 'border-sky-400 bg-sky-50 text-sky-800 dark:border-sky-700 dark:bg-sky-950/60 dark:text-sky-200'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
            title="Toggle live NDJSON response streaming"
          >
            {streamMode ? 'Streaming On' : 'Stream'}
          </button>
        )}
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask your Freelancer AI Assistant..."
          className="flex-1 rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-xs text-[#0B1F3A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
        />
        <button
          type="submit"
          disabled={sending || disabled || !input.trim()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F294A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163864] disabled:opacity-50"
        >
          {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
          Send
        </button>
      </form>
    </div>
  );
}
