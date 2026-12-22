import { AlertTriangle, CheckCircle2, HelpCircle, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import type { FreelancerProjectAnalysisData } from '../../types/freelancerAi';

interface FreelancerProjectAnalysisProps {
  analysis: FreelancerProjectAnalysisData | null;
  running: boolean;
  onRunAnalysis: () => Promise<void>;
}

function ListSection({ title, items, emptyText = 'None identified.' }: { title: string; items: string[]; emptyText?: string }) {
  return (
    <div className="rounded-xl border border-slate-100 p-3.5 dark:border-slate-800">
      <h4 className="text-[11px] font-bold uppercase tracking-wide text-[#0B1F3A] dark:text-sky-200">{title}</h4>
      {items.length === 0 ? (
        <p className="mt-1.5 text-xs text-slate-500">{emptyText}</p>
      ) : (
        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-300">
          {items.map((item, idx) => (
            <li key={`${title}-${idx}`}>{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function FreelancerProjectAnalysis({ analysis, running, onRunAnalysis }: FreelancerProjectAnalysisProps) {
  return (
    <div className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A] dark:text-white">
            <Sparkles className="h-4 w-4 text-sky-600" />
            14-Point AI Project Analysis
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Clearly separates Client-Confirmed Requirements from AI-Generated Recommendations and Missing Information.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onRunAnalysis()}
          disabled={running}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F294A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#163864] disabled:opacity-50"
        >
          {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          {analysis ? 'Re-run Analysis' : 'Run Project Analysis'}
        </button>
      </div>

      {!analysis ? (
        <div className="rounded-xl border border-dashed border-sky-200 p-6 text-center text-xs text-slate-500 dark:border-slate-700">
          No saved analysis yet. Click <strong>Run Project Analysis</strong> to analyze confirmed requirements, technical risks, and missing details using TwinBridge AI.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl bg-sky-50/70 p-4 dark:bg-slate-900/70">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#0B1F3A] dark:text-white">Project Summary</span>
              <div className="flex items-center gap-2 text-[11px]">
                <span className="rounded-full bg-slate-200 px-2 py-0.5 font-semibold capitalize dark:bg-slate-800">
                  Complexity: {analysis.development_complexity.replace('_', ' ')}
                </span>
                <span className="rounded-full bg-sky-100 px-2 py-0.5 font-semibold text-sky-800 dark:bg-sky-950 dark:text-sky-200">
                  Confidence: {Math.round(analysis.confidence * 100)}%
                </span>
              </div>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-700 dark:text-slate-300">{analysis.project_summary}</p>
            {analysis.suggested_implementation_approach && (
              <p className="mt-2 text-xs text-slate-700 dark:text-slate-300">
                <strong className="text-amber-700 dark:text-amber-300">AI Suggested Approach (Not Client-Approved): </strong>
                {analysis.suggested_implementation_approach}
              </p>
            )}
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3.5 dark:border-emerald-900/50 dark:bg-emerald-950/20">
              <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Client-Confirmed Requirements
              </h4>
              {analysis.client_confirmed_requirements.length === 0 ? (
                <p className="mt-1.5 text-xs text-slate-500">No client-confirmed requirements published yet.</p>
              ) : (
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-200">
                  {analysis.client_confirmed_requirements.map((item, i) => (
                    <li key={`conf-${i}`}>{item}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-3.5 dark:border-amber-900/50 dark:bg-amber-950/20">
              <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                <HelpCircle className="h-3.5 w-3.5" />
                Missing Information
              </h4>
              {analysis.missing_information.length === 0 ? (
                <p className="mt-1.5 text-xs text-slate-500">No missing information detected.</p>
              ) : (
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-200">
                  {analysis.missing_information.map((item, i) => (
                    <li key={`miss-${i}`}>{item}</li>
                  ))}
                </ul>
              )}
            </div>

            <ListSection title="Main Objectives" items={analysis.main_objectives} />
            <ListSection title="Functional Requirements" items={analysis.functional_requirements} />
            <ListSection title="Technical Requirements" items={analysis.technical_requirements} />
            <ListSection title="Recommended Technologies (AI Suggestion)" items={analysis.recommended_technologies} />
            <ListSection title="Required Skills" items={analysis.required_skills} />
            <ListSection title="Suggested Milestones (AI Estimate)" items={analysis.suggested_milestones} />
            <ListSection title="Questions to Ask Client" items={analysis.questions_to_ask_client} />
            <ListSection title="Testing Recommendations" items={analysis.testing_recommendations} />
          </div>

          <div className="rounded-xl border border-rose-200/70 bg-rose-50/40 p-3.5 dark:border-rose-900/50 dark:bg-rose-950/20">
            <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-rose-800 dark:text-rose-300">
              <AlertTriangle className="h-3.5 w-3.5" />
              Potential Technical Risks
            </h4>
            {analysis.potential_technical_risks.length === 0 ? (
              <p className="mt-1.5 text-xs text-slate-500">No major technical risks flagged.</p>
            ) : (
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-200">
                {analysis.potential_technical_risks.map((risk, i) => (
                  <li key={`risk-${i}`}>{risk}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
