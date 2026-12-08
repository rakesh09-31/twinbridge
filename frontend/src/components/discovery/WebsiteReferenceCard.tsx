import type { DiscoveryResultRecord } from '../../types/solutionDiscovery';
import { CreateProposalButton } from './CreateProposalButton';
import { SaveReferenceButton } from './SaveReferenceButton';

interface WebsiteReferenceCardProps {
  item: DiscoveryResultRecord;
  onSelect: (item: DiscoveryResultRecord) => void;
  onToggleBookmark: (item: DiscoveryResultRecord) => void;
  onShare: (item: DiscoveryResultRecord) => void;
  onCreateProposal: (item: DiscoveryResultRecord) => void;
  proposalCreated?: boolean;
}

export function WebsiteReferenceCard({
  item,
  onSelect,
  onToggleBookmark,
  onShare,
  onCreateProposal,
  proposalCreated = false,
}: WebsiteReferenceCardProps) {
  return (
    <div className="rounded-2xl border border-[#242424] bg-[#101010] p-4 transition hover:border-[#B85CFF]/60">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                item.is_live_web_verified
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {item.is_live_web_verified ? `Live Web (${item.source_provider})` : 'AI-Only (Unverified)'}
            </span>
            <span className="rounded-full bg-[#151515] px-2.5 py-0.5 text-[11px] text-zinc-400">
              {item.category.replace(/_/g, ' ')}
            </span>
          </div>
          <h3 className="mt-2 text-base font-semibold text-white">{item.title}</h3>
          {item.domain && <p className="text-xs text-[#00C8F5]">{item.domain}</p>}
        </div>

        <span className="rounded-lg bg-[#151515] px-2.5 py-1 text-xs font-semibold text-[#B85CFF]">
          {Math.round((item.relevance_score || 0) * 100)}% fit
        </span>
      </div>

      <p className="mt-2 text-sm text-zinc-300">{item.why_relevant || item.snippet}</p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onSelect(item)}
          className="rounded-xl border border-[#242424] bg-[#151515] px-3 py-1.5 text-xs font-semibold text-white hover:border-[#B85CFF]"
        >
          Inspect & Evaluate
        </button>
        {item.url && (
          <a
            href={item.url}
            target="_blank"
            rel="noreferrer"
            className="rounded-xl border border-[#242424] bg-[#151515] px-3 py-1.5 text-xs font-semibold text-[#00C8F5] hover:border-[#00C8F5]"
          >
            Open URL ↗
          </a>
        )}
        <SaveReferenceButton
          isBookmarked={Boolean(item.is_bookmarked)}
          onToggle={() => onToggleBookmark(item)}
        />
        <button
          type="button"
          onClick={() => onShare(item)}
          className="rounded-xl border border-[#242424] bg-[#151515] px-3 py-1.5 text-xs font-semibold text-zinc-300 hover:border-[#B85CFF] hover:text-white"
        >
          Share
        </button>
        <CreateProposalButton
          created={proposalCreated}
          onCreateProposal={() => onCreateProposal(item)}
        />
      </div>
    </div>
  );
}
