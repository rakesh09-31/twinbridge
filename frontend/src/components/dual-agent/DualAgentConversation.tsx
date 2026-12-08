import { useState, type FormEvent } from 'react';
import { Loader2, Play, Send } from 'lucide-react';
import type { DualAgentMessageRecord } from '../../types/dualAgent';
import { AgentMessageCard } from './AgentMessageCard';

interface DualAgentConversationProps {
  messages: DualAgentMessageRecord[];
  running: boolean;
  sending: boolean;
  onRunExchange: (topic: string) => Promise<void>;
  onPostTopic: (content: string) => Promise<void>;
}

export function DualAgentConversation({
  messages,
  running,
  sending,
  onRunExchange,
  onPostTopic,
}: DualAgentConversationProps) {
  const [topic, setTopic] = useState('');

  const handleRun = async (e: FormEvent) => {
    e.preventDefault();
    const clean = topic.trim();
    if (!clean || running) return;
    setTopic('');
    await onRunExchange(clean);
  };

  return (
    <section className="flex flex-col rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-bold text-[#0B1F3A] dark:text-white">Dual-Agent Coordination Stream</h2>
          <p className="text-[11px] text-slate-500">
            Bounded exchanges (max 4/run) between Client AI Twin and Freelancer AI Assistant.
          </p>
        </div>
      </div>

      <div className="my-2 flex-1 space-y-3 overflow-y-auto" style={{ maxHeight: '460px' }}>
        {messages.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-500">
            No dual-agent exchanges yet. Enter a coordination topic below to start a bounded exchange.
          </p>
        ) : (
          messages.map((m) => <AgentMessageCard key={m.id} message={m} />)
        )}
      </div>

      <form onSubmit={(e) => void handleRun(e)} className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
        <input
          type="text"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="Enter coordination topic (e.g., Clarify checkout flow & deadline feasibility)..."
          className="min-w-[220px] flex-1 rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-xs text-[#0B1F3A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
        />
        <button
          type="button"
          disabled={sending || !topic.trim()}
          onClick={() => {
            const clean = topic.trim();
            if (clean) {
              setTopic('');
              void onPostTopic(clean);
            }
          }}
          className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 px-3.5 py-2 text-xs font-semibold text-[#0F294A] hover:bg-sky-50 disabled:opacity-50 dark:border-slate-700 dark:text-sky-200"
        >
          {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
          Post Note
        </button>
        <button
          type="submit"
          disabled={running || !topic.trim()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F294A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163864] disabled:opacity-50"
        >
          {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          Run Dual-Agent Exchange
        </button>
      </form>
    </section>
  );
}
