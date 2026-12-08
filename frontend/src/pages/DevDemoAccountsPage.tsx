import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

interface DemoAccountInfo {
  id: string;
  username: string;
  full_name: string;
  email: string;
  role: 'client' | 'freelancer';
  primary_skill?: string;
  skills?: string[];
}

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

export function DevDemoAccountsPage() {
  const [envName, setEnvName] = useState('');
  const [accounts, setAccounts] = useState<DemoAccountInfo[]>([]);
  const [connections, setConnections] = useState<DemoConnectionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const baseUrl = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
      const resp = await fetch(`${baseUrl}/api/dev/demo-status`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      setEnvName(data.environment || 'development');
      setAccounts(data.accounts || []);
      setConnections(data.connections || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dev demo status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const clients = accounts.filter((a) => a.role === 'client');
  const freelancers = accounts.filter((a) => a.role === 'freelancer');

  return (
    <div className="min-h-screen bg-[#050505] px-4 py-8 text-white">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#242424] bg-[#101010] p-5">
          <div>
            <span className="rounded-full bg-amber-500/15 px-3 py-1 text-[11px] font-semibold text-amber-300">
              Development Only • {envName || 'development'}
            </span>
            <h1 className="mt-2 text-2xl font-bold">TwinBridge AI — Demo Accounts</h1>
            <p className="text-xs text-zinc-400">
              Live database status for demo clients and freelancers. Temporary passwords are stored only locally in backend/scripts/.demo_credentials.local.json.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/dev/demo-connections"
              className="rounded-xl border border-[#242424] bg-[#151515] px-4 py-2 text-xs font-semibold text-[#00C8F5] hover:border-[#00C8F5]"
            >
              Connection Dashboard
            </Link>
            <button
              type="button"
              onClick={() => void loadStatus()}
              className="tb-hero-gradient rounded-xl px-4 py-2 text-xs font-semibold text-white"
            >
              Refresh Live State
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-[#242424] bg-[#101010] p-8 text-center text-xs text-zinc-400">
            Loading live demo accounts…
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-2">
            <section className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-[#B85CFF]">
                Client Demo Accounts ({clients.length})
              </h2>
              {clients.map((c) => {
                const cConns = connections.filter((x) => x.client_username === c.username);
                const projTitle = cConns[0]?.project_title || 'No project yet';
                return (
                  <div key={c.id} className="rounded-2xl border border-[#242424] bg-[#101010] p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-white">{c.full_name}</h3>
                        <p className="text-xs text-[#00C8F5]">@{c.username} • {c.email}</p>
                        <p className="mt-1 text-xs text-zinc-400">Project: {projTitle}</p>
                      </div>
                      <Link
                        to={`/login?username=${encodeURIComponent(c.username)}`}
                        className="rounded-xl border border-[#B85CFF]/50 bg-[#B85CFF]/15 px-3 py-1.5 text-xs font-semibold text-[#B85CFF] hover:bg-[#B85CFF]/25"
                      >
                        Prefill Login
                      </Link>
                    </div>
                  </div>
                );
              })}
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-[#EC45F5]">
                Freelancer Demo Accounts ({freelancers.length})
              </h2>
              {freelancers.map((f) => {
                const fConns = connections.filter((x) => x.freelancer_username === f.username);
                return (
                  <div key={f.id} className="rounded-2xl border border-[#242424] bg-[#101010] p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-white">{f.full_name}</h3>
                        <p className="text-xs text-[#00C8F5]">@{f.username} • {f.email}</p>
                        <p className="mt-1 text-xs text-zinc-300">
                          {f.primary_skill || 'Freelancer'} {f.skills?.length ? `• ${f.skills.join(', ')}` : ''}
                        </p>
                        <p className="mt-1 text-[11px] text-zinc-400">
                          Projects: {fConns.map((x) => `${x.project_title} (${x.invitation_status})`).join(', ') || 'None'}
                        </p>
                      </div>
                      <Link
                        to={`/login?username=${encodeURIComponent(f.username)}`}
                        className="rounded-xl border border-[#EC45F5]/50 bg-[#EC45F5]/15 px-3 py-1.5 text-xs font-semibold text-[#EC45F5] hover:bg-[#EC45F5]/25"
                      >
                        Prefill Login
                      </Link>
                    </div>
                  </div>
                );
              })}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
