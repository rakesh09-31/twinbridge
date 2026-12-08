import { FileText, Loader2 } from 'lucide-react';
import type { DualAgentSummaryData } from '../../types/dualAgent';

interface DualAgentSummaryProps {
  summary: DualAgentSummaryData | null;
  loading: boolean;
  onGenerate: () => Promise<void>;
}

export function DualAgentSummary({ summary, loading, onGenerate }: DualAgentSummaryProps) {
  return (
    <section className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#0B1F3A] dark:text-white">
          <FileText className="h-4 w-4 text-sky-600" />
          Coordination Summary
        </h3>
        <button
          type="button"
          disabled={loading}
          onClick={() => void onGenerate()}
          className="inline-flex items-center gap-1 rounded-lg bg-[#0F294A] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
        >
          {loading && <Loader2 className="h-3 w-3 animate-spin" />}
          Generate Summary
        </button>
      </div>

      {summary ? (
        <div className="mt-3 space-y-2 text-xs text-slate-700 dark:text-slate-300">
          <p className="rounded-xl bg-sky-50/70 p-3 dark:bg-slate-900">{summary.summary}</p>
          {summary.key_agreements.length > 0 && (
            <p>
              <strong>Key Agreements:</strong> {summary.key_agreements.join('; ')}
            </p>
          )}
          {summary.open_clarifications.length > 0 && (
            <p>
              <strong>Open Clarifications:</strong> {summary.open_clarifications.join('; ')}
            </p>
          )}
          {summary.next_human_actions.length > 0 && (
            <p>
              <strong>Next Human Actions:</strong> {summary.next_human_actions.join('; ')}
            </p>
          )}
        </div>
      ) : (
        <p className="mt-2 text-xs text-slate-500">Generate a summary of agreements, clarifications, and human next steps.</p>
      )}
    </section>
  );
}
