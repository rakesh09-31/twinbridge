import { useState } from 'react';
import { DISCOVERY_CATEGORY_OPTIONS, type DiscoveryCategory } from '../../types/solutionDiscovery';

interface DiscoverySearchBarProps {
  onSearch: (problemStatement: string, categories: DiscoveryCategory[]) => Promise<void>;
  loading: boolean;
  defaultProblem?: string;
}

export function DiscoverySearchBar({
  onSearch,
  loading,
  defaultProblem = '',
}: DiscoverySearchBarProps) {
  const [problem, setProblem] = useState(defaultProblem);
  const [selected, setSelected] = useState<DiscoveryCategory[]>([
    'similar_websites',
    'ui_ux_design',
    'frontend_backend_tech',
    'apis_integrations',
  ]);

  const toggleCategory = (cat: DiscoveryCategory) => {
    setSelected((prev) =>
      prev.includes(cat) ? (prev.length > 1 ? prev.filter((c) => c !== cat) : prev) : [...prev, cat],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!problem.trim() || loading) return;
    await onSearch(problem.trim(), selected);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-[#242424] bg-[#101010] p-5 shadow-lg shadow-purple-950/10"
    >
      <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-zinc-400">
        Describe what you want to discover or solve
      </label>
      <div className="flex flex-col gap-3 sm:flex-row">
        <input
          type="text"
          value={problem}
          onChange={(e) => setProblem(e.target.value)}
          placeholder="e.g., Real-time collaborative whiteboard with AI diagramming, auth, and billing"
          className="flex-1 rounded-xl border border-[#242424] bg-[#151515] px-4 py-3 text-sm text-white placeholder-zinc-500 focus:border-[#B85CFF] focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || !problem.trim()}
          className="tb-hero-gradient rounded-xl px-6 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? 'Discovering…' : 'Discover Solutions'}
        </button>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {DISCOVERY_CATEGORY_OPTIONS.map((opt) => {
          const active = selected.includes(opt.id);
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => toggleCategory(opt.id)}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                active
                  ? 'border-[#B85CFF] bg-[#B85CFF]/20 text-white'
                  : 'border-[#242424] bg-[#151515] text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </form>
  );
}
