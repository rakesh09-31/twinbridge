interface ApprovalHistoryPanelProps {
  governance: Record<string, any>;
}

export function ApprovalHistoryPanel({ governance }: ApprovalHistoryPanelProps) {
  const pending = (governance?.pending_approvals as Array<Record<string, any>>) || [];
  const approved = (governance?.approved_proposals as Array<Record<string, any>>) || [];
  const rejected = (governance?.rejected_proposals as Array<Record<string, any>>) || [];

  return (
    <div className="rounded-2xl border border-[#242424] bg-[#101010] p-5 space-y-3">
      <h3 className="text-sm font-semibold text-white">Governance & Approvals</h3>
      <div className="flex flex-wrap gap-3 text-xs">
        <span className="rounded-full bg-amber-500/15 px-3 py-1 text-amber-300">
          Pending: {pending.length}
        </span>
        <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-emerald-300">
          Approved: {approved.length}
        </span>
        <span className="rounded-full bg-rose-500/15 px-3 py-1 text-rose-300">
          Rejected: {rejected.length}
        </span>
      </div>
    </div>
  );
}
