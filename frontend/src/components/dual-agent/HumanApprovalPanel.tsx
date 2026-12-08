import { ShieldAlert } from 'lucide-react';
import type { DualAgentProposalRecord } from '../../types/dualAgent';
import { AgentProposalCard } from './AgentProposalCard';

interface HumanApprovalPanelProps {
  proposals: DualAgentProposalRecord[];
  viewerRole: 'client' | 'freelancer';
  onReview: (proposalId: string, decision: 'approved' | 'rejected' | 'needs_clarification', note: string) => Promise<void>;
}

export function HumanApprovalPanel({ proposals, viewerRole, onReview }: HumanApprovalPanelProps) {
  return (
    <section className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
      <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#0B1F3A] dark:text-white">
        <ShieldAlert className="h-4 w-4 text-amber-600" />
        Proposals & Human Approvals ({proposals.length})
      </h3>
      <p className="mt-1 text-[11px] text-slate-500">
        AI proposals are never approved automatically. Only the authorized human reviewer can approve or reject.
      </p>
      <div className="mt-3 space-y-2.5">
        {proposals.length === 0 ? (
          <p className="text-xs text-slate-500">No proposals or clarification requests yet.</p>
        ) : (
          proposals.map((p) => (
            <AgentProposalCard key={p.id} proposal={p} viewerRole={viewerRole} onReview={onReview} />
          ))
        )}
      </div>
    </section>
  );
}
