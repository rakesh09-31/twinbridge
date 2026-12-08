import type { DualAgentMessageRecord } from '../../types/dualAgent';

interface AgentMessageCardProps {
  message: DualAgentMessageRecord;
}

export function AgentMessageCard({ message }: AgentMessageCardProps) {
  const isClientTwin = message.sender_agent === 'client_ai_twin';
  const badgeLabel = isClientTwin
    ? 'Client AI Twin'
    : message.sender_agent === 'freelancer_ai_assistant'
      ? 'Freelancer AI Assistant'
      : 'Dual-Agent System';

  return (
    <div
      className={`rounded-xl border p-3.5 text-xs ${
        isClientTwin
          ? 'border-violet-200 bg-violet-50/50 dark:border-violet-900/50 dark:bg-violet-950/20'
          : 'border-sky-200 bg-sky-50/50 dark:border-sky-900/50 dark:bg-slate-900/70'
      }`}
    >
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px]">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full px-2 py-0.5 font-bold ${
              isClientTwin
                ? 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200'
                : 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200'
            }`}
          >
            {badgeLabel}
          </span>
          <span className="rounded bg-slate-200/70 px-1.5 py-0.5 font-semibold capitalize dark:bg-slate-800">
            {message.message_type.replace(/_/g, ' ')}
          </span>
          <span className="text-slate-500">Est. confidence: {Math.round(message.confidence * 100)}%</span>
        </div>
        <span className="text-slate-500">{new Date(message.created_at).toLocaleString()}</span>
      </div>

      <p className="whitespace-pre-wrap leading-relaxed text-slate-800 dark:text-slate-100">
        {message.message_content}
      </p>

      {message.clarification_questions.length > 0 && (
        <div className="mt-2 rounded-lg bg-amber-50 p-2 text-[11px] text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <strong>Clarification Questions:</strong>
          <ul className="mt-1 list-disc pl-4">
            {message.clarification_questions.map((q, idx) => (
              <li key={idx}>{q}</li>
            ))}
          </ul>
        </div>
      )}

      {message.technical_recommendations.length > 0 && (
        <p className="mt-1.5 text-[11px] text-slate-600 dark:text-slate-300">
          <strong>Recommendations (AI-generated, not approved):</strong>{' '}
          {message.technical_recommendations.join('; ')}
        </p>
      )}
    </div>
  );
}
