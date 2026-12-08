import { useEffect, useState } from 'react';
import { Check, Layers, Loader2, Save, Sparkles } from 'lucide-react';
import type { FreelancerTechnicalPlanRecord } from '../../types/freelancerAi';

interface FreelancerTechnicalPlanProps {
  plan: FreelancerTechnicalPlanRecord | null;
  generating: boolean;
  saving: boolean;
  onGenerate: (instructions: string) => Promise<void>;
  onSave: (payload: {
    title: string;
    project_understanding: string;
    phases: FreelancerTechnicalPlanRecord['phases'];
    is_freelancer_approved: boolean;
    status: 'draft' | 'approved' | 'outdated';
  }) => Promise<void>;
}

export function FreelancerTechnicalPlan({
  plan,
  generating,
  saving,
  onGenerate,
  onSave,
}: FreelancerTechnicalPlanProps) {
  const [instructions, setInstructions] = useState('');
  const [title, setTitle] = useState('');
  const [understanding, setUnderstanding] = useState('');
  const [phases, setPhases] = useState<FreelancerTechnicalPlanRecord['phases']>([]);
  const [approved, setApproved] = useState(false);

  useEffect(() => {
    if (plan) {
      setTitle(plan.title);
      setUnderstanding(plan.project_understanding);
      setPhases(plan.phases || []);
      setApproved(Boolean(plan.is_freelancer_approved));
    }
  }, [plan]);

  const updateTaskField = (
    phaseIdx: number,
    taskIdx: number,
    field: 'title' | 'description' | 'priority',
    value: string,
  ) => {
    setPhases((prev) =>
      prev.map((p, pi) =>
        pi !== phaseIdx
          ? p
          : {
              ...p,
              tasks: p.tasks.map((t, ti) => (ti !== taskIdx ? t : { ...t, [field]: value })),
            },
      ),
    );
  };

  return (
    <div className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A] dark:text-white">
            <Layers className="h-4 w-4 text-sky-600" />
            7-Phase Technical Development Plan
          </h3>
          <p className="text-[11px] text-amber-700 dark:text-amber-300">
            All complexity and phase estimates are AI-generated suggestions, not client-agreed deadlines.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Optional focus (e.g., React + FastAPI)..."
            className="rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <button
            type="button"
            onClick={() => void onGenerate(instructions)}
            disabled={generating}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F294A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#163864] disabled:opacity-50"
          >
            {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {plan ? 'Regenerate Plan' : 'Generate Technical Plan'}
          </button>
        </div>
      </div>

      {!plan ? (
        <div className="rounded-xl border border-dashed border-sky-200 p-6 text-center text-xs text-slate-500 dark:border-slate-700">
          No technical plan generated yet. Click <strong>Generate Technical Plan</strong> to create an editable 7-phase implementation roadmap.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3">
            <label className="block text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Plan Title</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </label>
            <label className="block text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Project Understanding</span>
              <textarea
                rows={3}
                value={understanding}
                onChange={(e) => setUnderstanding(e.target.value)}
                className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </label>
          </div>

          <div className="space-y-3">
            {phases.map((phase, pIdx) => (
              <div key={`${phase.phase_number}-${pIdx}`} className="rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
                <h4 className="text-xs font-bold text-[#0B1F3A] dark:text-sky-200">
                  Phase {phase.phase_number}: {phase.phase_name}
                </h4>
                <div className="mt-2 space-y-2">
                  {phase.tasks.map((task, tIdx) => (
                    <div key={`${pIdx}-${tIdx}`} className="rounded-lg bg-slate-50 p-2.5 text-xs dark:bg-slate-900/70">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={task.title}
                          onChange={(e) => updateTaskField(pIdx, tIdx, 'title', e.target.value)}
                          className="flex-1 rounded border border-slate-200 bg-white px-2 py-1 font-semibold dark:border-slate-700 dark:bg-slate-950"
                        />
                        <select
                          value={task.priority}
                          onChange={(e) => updateTaskField(pIdx, tIdx, 'priority', e.target.value)}
                          className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
                        >
                          <option value="low">low</option>
                          <option value="medium">medium</option>
                          <option value="high">high</option>
                          <option value="critical">critical</option>
                        </select>
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          Est: {task.estimated_complexity}
                        </span>
                      </div>
                      <textarea
                        rows={2}
                        value={task.description}
                        onChange={(e) => updateTaskField(pIdx, tIdx, 'description', e.target.value)}
                        className="mt-1.5 w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
                      />
                      {task.required_skills.length > 0 && (
                        <p className="mt-1 text-[10px] text-slate-500">
                          Skills: {task.required_skills.join(', ')} {task.expected_outcome ? `| Outcome: ${task.expected_outcome}` : ''}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={approved}
                onChange={(e) => setApproved(e.target.checked)}
                className="rounded border-slate-300"
              />
              Mark as my approved working plan (Freelancer-only; does not alter client deadlines)
            </label>
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                void onSave({
                  title: title || 'Technical Implementation Plan',
                  project_understanding: understanding,
                  phases,
                  is_freelancer_approved: approved,
                  status: approved ? 'approved' : 'draft',
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : approved ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
              Save Technical Plan
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
