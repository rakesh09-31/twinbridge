import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

interface DemoConnectionInfo {
  project_id: string;
  project_title: string;
  project_status: string;
  client_username: string;
  client_name: string;
  freelancer_username: string;
  freelancer_name: string;
  invitation_status: string;
  direct_chat_active: boolean;
}

export function DevDemoConnectionsPage() {
  const [connections, setConnections] = useState<DemoConnectionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadConnections = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const baseUrl = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
      const resp = await fetch(`${baseUrl}/api/dev/demo-status`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      setConnections(data.connections || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load demo connections.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConnections();
  }, [loadConnections]);

  const grouped = connections.reduce<Record<string, DemoConnectionInfo[]>>((acc, item) => {
    const key = `${item.client_name} (@${item.client_username}) — ${item.project_title}`;
    acc[key] = acc[key] || [];
    acc[key].push(item);
    return acc;
  }, {});

  return (
    <div className="min-h-screen bg-[#050505] px-4 py-8 text-white">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#242424] bg-[#101010] p-5">
          <div>
            <span className="rounded-full bg-amber-500/15 px-3 py-1 text-[11px] font-semibold text-amber-300">
              Development Only • Live DB State
            </span>
            <h1 className="mt-2 text-2xl font-bold">Demo Connection Dashboard</h1>
            <p className="text-xs text-zinc-400">
              Live client-project-freelancer relationships, membership status, and direct chat status.
            </p>
          </div>
          <Link
            to="/dev/demo-accounts"
            className="rounded-xl border border-[#242424] bg-[#151515] px-4 py-2 text-xs font-semibold text-[#B85CFF] hover:border-[#B85CFF]"
          >
            Demo Accounts
          </Link>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-[#242424] bg-[#101010] p-8 text-center text-xs text-zinc-400">
            Loading live project connections…
          </div>
        ) : Object.keys(grouped).length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#242424] bg-[#101010] p-8 text-center text-xs text-zinc-400">
            No demo project connections found in database yet.
          </div>
        ) : (
          <div className="space-y-4">
            {Object.entries(grouped).map(([groupTitle, rows]) => (
              <div key={groupTitle} className="rounded-2xl border border-[#242424] bg-[#101010] p-5 space-y-3">
                <h2 className="text-sm font-bold text-white">{groupTitle}</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  {rows.map((r) => (
                    <div
                      key={`${r.project_id}-${r.freelancer_username}`}
                      className="rounded-xl border border-[#242424] bg-[#151515] p-3 text-xs space-y-1"
                    >
                      <p className="font-semibold text-[#00C8F5]">
                        {r.freelancer_name} (@{r.freelancer_username})
                      </p>
                      <p className="text-zinc-300">
                        Invitation & Membership:{' '}
                        <span className={r.invitation_status === 'accepted' ? 'text-emerald-300' : 'text-amber-300'}>
                          {r.invitation_status}
                        </span>
                      </p>
                      <p className="text-zinc-400">
                        Direct Chat: {r.direct_chat_active ? 'Active conversation' : 'Not started'}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
