import { useState } from 'react';
import type { DiscoveryResultRecord } from '../../types/solutionDiscovery';

interface DiscoveryDetailPanelProps {
  item: DiscoveryResultRecord | null;
  analyzing: boolean;
  onAnalyze: (item: DiscoveryResultRecord, focusQuestion: string) => Promise<void>;
  onClose: () => void;
}

export function DiscoveryDetailPanel({
  item,
  analyzing,
  onAnalyze,
  onClose,
}: DiscoveryDetailPanelProps) {
  const [question, setQuestion] = useState('');

  if (!item) return null;

  const deep = item.ai_analysis?.deep_evaluation;

  return (
    <div className="rounded-2xl border border-[#B85CFF]/50 bg-[#101010] p-5 shadow-xl shadow-purple-950/20">
      <div className="flex items-start justify-between gap-3">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#B85CFF]">
            Reference Deep Inspection
          </span>
          <h3 className="mt-1 text-lg font-bold text-white">{item.title}</h3>
          {item.url && (
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-[#00C8F5] hover:underline"
            >
              {item.url}
            </a>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-[#242424] px-2.5 py-1 text-xs text-zinc-400 hover:text-white"
        >
          Close
        </button>
      </div>

      <p className="mt-3 text-sm text-zinc-300">{item.why_relevant || item.snippet}</p>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-[#242424] bg-[#151515] p-3">
          <h4 className="text-xs font-semibold text-emerald-300">Pros</h4>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-zinc-300">
            {(item.pros.length ? item.pros : ['No pros listed yet']).map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-xl border border-[#242424] bg-[#151515] p-3">
          <h4 className="text-xs font-semibold text-amber-300">Limitations & Risks</h4>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-zinc-300">
            {(item.cons.length ? item.cons : ['No limitations listed yet']).map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask Qwen3:4B a specific question about integrating this..."
          className="flex-1 rounded-xl border border-[#242424] bg-[#151515] px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-[#B85CFF] focus:outline-none"
        />
        <button
          type="button"
          disabled={analyzing}
          onClick={() => onAnalyze(item, question)}
          className="tb-hero-gradient rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
        >
          {analyzing ? 'Evaluating…' : 'Run Qwen3:4B Deep Analysis'}
        </button>
      </div>

      {deep && (
        <div className="mt-4 rounded-xl border border-[#B85CFF]/30 bg-[#151515] p-4">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-white">Qwen3:4B Deep Evaluation</h4>
            <span className="text-xs font-semibold text-[#00C8F5]">
              Fit: {Math.round((deep.fit_score || 0) * 100)}% • {deep.complexity_level} complexity
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-zinc-300">{deep.summary}</p>
          {deep.integration_steps.length > 0 && (
            <div className="mt-3">
              <p className="text-[11px] font-semibold text-zinc-400">Integration Steps:</p>
              <ol className="mt-1 list-decimal space-y-1 pl-4 text-xs text-zinc-300">
                {deep.integration_steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
