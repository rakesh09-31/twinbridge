import type { DiscoveryResultRecord } from '../../types/solutionDiscovery';
import { WebsiteReferenceCard } from './WebsiteReferenceCard';

interface DiscoveryResultsListProps {
  results: DiscoveryResultRecord[];
  onSelect: (item: DiscoveryResultRecord) => void;
  onToggleBookmark: (item: DiscoveryResultRecord) => void;
  onShare: (item: DiscoveryResultRecord) => void;
  onCreateProposal: (item: DiscoveryResultRecord) => void;
  createdProposalResultIds: Record<string, boolean>;
}

export function DiscoveryResultsList({
  results,
  onSelect,
  onToggleBookmark,
  onShare,
  onCreateProposal,
  createdProposalResultIds,
}: DiscoveryResultsListProps) {
  if (!results.length) {
    return (
      <div className="rounded-2xl border border-dashed border-[#242424] bg-[#101010] p-8 text-center text-sm text-zinc-400">
        No discovery results match the current filter. Run a search above to explore solutions.
      </div>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {results.map((item) => (
        <WebsiteReferenceCard
          key={item.id}
          item={item}
          onSelect={onSelect}
          onToggleBookmark={onToggleBookmark}
          onShare={onShare}
          onCreateProposal={onCreateProposal}
          proposalCreated={Boolean(createdProposalResultIds[item.id])}
        />
      ))}
    </div>
  );
}
