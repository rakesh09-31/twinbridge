import { Bot, ShieldCheck } from 'lucide-react';
import type { AiModelHealthResponse } from '../../types/aiTwin';
import type { DualAgentConversationRecord } from '../../types/dualAgent';

interface AgentStatusIndicatorProps {
  aiHealth: AiModelHealthResponse;
  conversation: DualAgentConversationRecord | null;
  maxExchanges: number;
}

export function AgentStatusIndicator({ aiHealth, conversation, maxExchanges }: AgentStatusIndicatorProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-100 px-3 py-1 text-xs font-bold text-violet-800 dark:bg-violet-950 dark:text-violet-200">
          <Bot className="h-3.5 w-3.5" />
          Client AI Twin
        </span>
        <span className="text-xs font-bold text-slate-400">↔</span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-3 py-1 text-xs font-bold text-sky-800 dark:bg-sky-950 dark:text-sky-200">
          <Bot className="h-3.5 w-3.5" />
          Freelancer AI Assistant
        </span>
        <span
          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
            aiHealth.model_available ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'
          }`}
        >
          {aiHealth.model_available ? 'AI Available' : 'AI Temporarily Unavailable'}
        </span>
      </div>

      <div className="flex items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300">
        <span className="inline-flex items-center gap-1 font-semibold">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          Status: {(conversation?.status || 'active').replace(/_/g, ' ')}
        </span>
        <span>
          Exchanges: {conversation?.exchange_count ?? 0} (max {maxExchanges}/run)
        </span>
      </div>
    </div>
  );
}
