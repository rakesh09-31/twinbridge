import { useState } from 'react';
import { Check, HelpCircle, X } from 'lucide-react';
import type { DualAgentProposalRecord } from '../../types/dualAgent';

interface AgentProposalCardProps {
  proposal: DualAgentProposalRecord;
  viewerRole: 'client' | 'freelancer';
  onReview: (proposalId: string, decision: 'approved' | 'rejected' | 'needs_clarification', note: string) => Promise<void>;
}

export function AgentProposalCard({ proposal, viewerRole, onReview }: AgentProposalCardProps) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const canReview =
    (proposal.approval_status === 'pending_review' || proposal.approval_status === 'needs_clarification') &&
    (proposal.required_reviewer_role === 'both' || proposal.required_reviewer_role === viewerRole);

  const submitReview = async (decision: 'approved' | 'rejected' | 'needs_clarification') => {
    setBusy(true);
    try {
      await onReview(proposal.id, decision, note);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold text-[#0B1F3A] dark:text-white">{proposal.title}</span>
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
          {proposal.approval_status.replace(/_/g, ' ')}
        </span>
      </div>
      <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">{proposal.details}</p>
      {proposal.reasoning_summary && (
        <p className="mt-1 text-[10px] text-slate-500">
          <strong>Reasoning:</strong> {proposal.reasoning_summary}
        </p>
      )}
      <p className="mt-1 text-[10px] text-slate-500">
        Proposed by: {proposal.proposed_by_agent.replace(/_/g, ' ')} · Reviewer: {proposal.required_reviewer_role}
      </p>

      {proposal.review_note && (
        <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
          Human Review Note: {proposal.review_note}
        </p>
      )}

      {canReview && (
        <div className="mt-2 space-y-1.5 border-t border-slate-100 pt-2 dark:border-slate-800">
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional review note..."
            className="w-full rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void submitReview('approved')}
              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[10px] font-semibold text-white"
            >
              <Check className="h-3 w-3" /> Approve
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void submitReview('needs_clarification')}
              className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 text-[10px] font-semibold text-white"
            >
              <HelpCircle className="h-3 w-3" /> Clarify
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void submitReview('rejected')}
              className="inline-flex items-center gap-1 rounded bg-rose-600 px-2.5 py-1 text-[10px] font-semibold text-white"
            >
              <X className="h-3 w-3" /> Reject
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
