import { useState } from 'react';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import type { DualAgentConflictRecord } from '../../types/dualAgent';

interface ProjectConflictPanelProps {
  conflicts: DualAgentConflictRecord[];
  detecting: boolean;
  onDetect: () => Promise<void>;
  onResolve: (
    conflictId: string,
    status: 'resolved' | 'rejected' | 'escalated',
    decision: string,
  ) => Promise<void>;
}

export function ProjectConflictPanel({
  conflicts,
  detecting,
  onDetect,
  onResolve,
}: ProjectConflictPanelProps) {
  const [decisions, setDecisions] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleResolve = async (id: string, status: 'resolved' | 'rejected' | 'escalated') => {
    const note = (decisions[id] || '').trim();
    if (!note) return;
    setBusyId(id);
    try {
      await onResolve(id, status, note);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#0B1F3A] dark:text-white">
          <AlertTriangle className="h-4 w-4 text-rose-600" />
          Detected Conflicts ({conflicts.length})
        </h3>
        <button
          type="button"
          disabled={detecting}
          onClick={() => void onDetect()}
          className="inline-flex items-center gap-1 rounded-lg bg-[#0F294A] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
        >
          {detecting && <Loader2 className="h-3 w-3 animate-spin" />}
          Detect Conflicts
        </button>
      </div>

      <div className="mt-3 space-y-3">
        {conflicts.length === 0 ? (
          <p className="text-xs text-slate-500">No conflicts detected yet.</p>
        ) : (
          conflicts.map((c) => (
            <div key={c.id} className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold capitalize text-[#0B1F3A] dark:text-white">
                  {c.conflict_category.replace(/_/g, ' ')}
                </span>
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase">
                  <span className="rounded bg-rose-100 px-1.5 py-0.5 text-rose-800">{c.severity}</span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">
                    {c.resolution_status.replace(/_/g, ' ')}
                  </span>
                </div>
              </div>
              <p className="mt-1.5 text-slate-700 dark:text-slate-300">{c.description}</p>
              {c.client_ai_position && (
                <p className="mt-1 text-[11px] text-violet-700 dark:text-violet-300">
                  <strong>Client AI Position:</strong> {c.client_ai_position}
                </p>
              )}
              {c.freelancer_ai_position && (
                <p className="mt-0.5 text-[11px] text-sky-700 dark:text-sky-300">
                  <strong>Freelancer AI Position:</strong> {c.freelancer_ai_position}
                </p>
              )}
              {c.suggested_resolution && (
                <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                  <strong>AI Suggested Resolution:</strong> {c.suggested_resolution}
                </p>
              )}
              {c.human_decision && (
                <p className="mt-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  Human Decision: {c.human_decision}
                </p>
              )}
              {c.resolution_status !== 'resolved' && c.resolution_status !== 'rejected' && (
                <div className="mt-2 space-y-1.5 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <input
                    type="text"
                    value={decisions[c.id] || ''}
                    onChange={(e) => setDecisions((prev) => ({ ...prev, [c.id]: e.target.value }))}
                    placeholder="Enter your human resolution decision..."
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busyId === c.id || !(decisions[c.id] || '').trim()}
                      onClick={() => void handleResolve(c.id, 'resolved')}
                      className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white disabled:opacity-50"
                    >
                      <Check className="h-3 w-3" /> Resolve
                    </button>
                    <button
                      type="button"
                      disabled={busyId === c.id || !(decisions[c.id] || '').trim()}
                      onClick={() => void handleResolve(c.id, 'escalated')}
                      className="rounded bg-amber-600 px-2 py-1 text-[10px] font-semibold text-white disabled:opacity-50"
                    >
                      Escalate
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
