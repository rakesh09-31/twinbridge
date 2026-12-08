import { DISCOVERY_CATEGORY_OPTIONS } from '../../types/solutionDiscovery';

interface DiscoveryCategoryTabsProps {
  activeCategory: string;
  onChange: (category: string) => void;
  counts: Record<string, number>;
  bookmarkedOnly: boolean;
  onToggleBookmarkedOnly: () => void;
}

export function DiscoveryCategoryTabs({
  activeCategory,
  onChange,
  counts,
  bookmarkedOnly,
  onToggleBookmarkedOnly,
}: DiscoveryCategoryTabsProps) {
  const totalCount = Object.values(counts).reduce((acc, n) => acc + n, 0);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onChange('all')}
          className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
            activeCategory === 'all'
              ? 'bg-gradient-to-r from-[#B85CFF] to-[#EC45F5] text-white'
              : 'border border-[#242424] bg-[#101010] text-zinc-400 hover:text-white'
          }`}
        >
          All ({totalCount})
        </button>
        {DISCOVERY_CATEGORY_OPTIONS.filter((c) => (counts[c.id] || 0) > 0).map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => onChange(cat.id)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              activeCategory === cat.id
                ? 'bg-gradient-to-r from-[#B85CFF] to-[#EC45F5] text-white'
                : 'border border-[#242424] bg-[#101010] text-zinc-400 hover:text-white'
            }`}
          >
            {cat.label} ({counts[cat.id] || 0})
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={onToggleBookmarkedOnly}
        className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
          bookmarkedOnly
            ? 'border-[#00C8F5] bg-[#00C8F5]/15 text-[#00C8F5]'
            : 'border-[#242424] bg-[#101010] text-zinc-400 hover:text-white'
        }`}
      >
        {bookmarkedOnly ? '★ Saved Only' : '☆ Saved Only'}
      </button>
    </div>
  );
}
