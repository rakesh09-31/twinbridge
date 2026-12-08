import type { DiscoveryRecommendationRecord } from '../../types/solutionDiscovery';

interface TechnologyRecommendationCardProps {
  recommendation: DiscoveryRecommendationRecord;
}

export function TechnologyRecommendationCard({
  recommendation,
}: TechnologyRecommendationCardProps) {
  return (
    <div className="rounded-2xl border border-[#242424] bg-[#151515] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="rounded-full bg-[#B85CFF]/20 px-2.5 py-0.5 text-[11px] font-semibold text-[#B85CFF]">
          {recommendation.category.replace(/_/g, ' ')}
        </span>
        <span
          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
            recommendation.is_live_web_verified
              ? 'bg-emerald-500/15 text-emerald-300'
              : 'bg-amber-500/15 text-amber-300'
          }`}
        >
          {recommendation.is_live_web_verified ? 'Web-backed' : 'AI-only'}
        </span>
      </div>
      <h4 className="mt-2 text-sm font-semibold text-white">{recommendation.title}</h4>
      <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">{recommendation.summary}</p>
      {recommendation.recommended_stack.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {recommendation.recommended_stack.map((tech) => (
            <span
              key={tech}
              className="rounded-md border border-[#242424] bg-[#101010] px-2 py-0.5 text-[11px] text-[#00C8F5]"
            >
              {tech}
            </span>
          ))}
        </div>
      )}
      {recommendation.tradeoffs && (
        <p className="mt-2 text-[11px] text-zinc-400">
          <strong className="text-zinc-300">Tradeoffs:</strong> {recommendation.tradeoffs}
        </p>
      )}
    </div>
  );
}
