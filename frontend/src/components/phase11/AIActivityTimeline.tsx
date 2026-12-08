interface AIActivityTimelineProps {
  aiActivity: Record<string, any>;
}

export function AIActivityTimeline({ aiActivity }: AIActivityTimelineProps) {
  const logs = (aiActivity?.audit_logs as Array<Record<string, any>>) || [];

  return (
    <div className="rounded-2xl border border-[#242424] bg-[#101010] p-5 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-white">AI Activity & Audit Timeline</h3>
        <span className="text-[11px] text-zinc-400">Private AI reasoning excluded</span>
      </div>
      {logs.length === 0 ? (
        <p className="text-xs text-zinc-400">No AI audit events recorded for this project yet.</p>
      ) : (
        <ul className="space-y-2">
          {logs.slice(0, 8).map((log, idx) => (
            <li
              key={`${log.created_at || idx}-${idx}`}
              className="rounded-xl border border-[#242424] bg-[#151515] px-3 py-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#B85CFF]">
                  {String(log.action_category || 'ai_action')}
                </span>
                <span className="text-[11px] text-zinc-400">
                  {String(log.approval_status || '')}
                </span>
              </div>
              <p className="mt-1 text-zinc-300">{String(log.action_description || '')}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
