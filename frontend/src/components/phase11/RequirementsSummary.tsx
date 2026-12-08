interface RequirementsSummaryProps {
  requirements: Record<string, any>;
}

export function RequirementsSummary({ requirements }: RequirementsSummaryProps) {
  const approved = (requirements?.approved as unknown[]) || [];
  const confirmed = (requirements?.confirmed as unknown[]) || [];
  const pending = (requirements?.pending as unknown[]) || [];
  const rejected = (requirements?.rejected as unknown[]) || [];

  return (
    <div className="rounded-2xl border border-[#242424] bg-[#101010] p-5">
      <h3 className="text-sm font-semibold text-white">Requirements Status</h3>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
        <div className="rounded-xl bg-[#151515] p-3">
          <p className="text-zinc-400">Approved</p>
          <p className="mt-1 text-base font-bold text-emerald-300">{approved.length}</p>
        </div>
        <div className="rounded-xl bg-[#151515] p-3">
          <p className="text-zinc-400">Confirmed</p>
          <p className="mt-1 text-base font-bold text-[#00C8F5]">{confirmed.length}</p>
        </div>
        <div className="rounded-xl bg-[#151515] p-3">
          <p className="text-zinc-400">Pending</p>
          <p className="mt-1 text-base font-bold text-amber-300">{pending.length}</p>
        </div>
        <div className="rounded-xl bg-[#151515] p-3">
          <p className="text-zinc-400">Rejected</p>
          <p className="mt-1 text-base font-bold text-rose-300">{rejected.length}</p>
        </div>
      </div>
    </div>
  );
}
