import type { DiscoverySessionRecord } from '../../types/solutionDiscovery';

interface DiscoveryHistoryProps {
  sessions: DiscoverySessionRecord[];
  activeSessionId?: string;
  onSelectSession: (sessionId: string) => void;
}

export function DiscoveryHistory({
  sessions,
  activeSessionId,
  onSelectSession,
}: DiscoveryHistoryProps) {
  if (!sessions.length) return null;

  return (
    <div className="rounded-2xl border border-[#242424] bg-[#101010] p-4">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
        Discovery History
      </h3>
      <div className="mt-3 space-y-2">
        {sessions.slice(0, 8).map((s) => {
          const active = s.id === activeSessionId;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelectSession(s.id)}
              className={`w-full rounded-xl border p-3 text-left transition ${
                active
                  ? 'border-[#B85CFF] bg-[#B85CFF]/15'
                  : 'border-[#242424] bg-[#151515] hover:border-zinc-600'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-white">
                  {s.problem_statement}
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    s.is_live_web_verified
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {s.is_live_web_verified ? s.search_provider : 'AI-only'}
                </span>
              </div>
              <p className="mt-1 line-clamp-1 text-[11px] text-zinc-400">{s.summary}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
