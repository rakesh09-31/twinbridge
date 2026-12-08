import { Search, Settings, UserCircle2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ConnectedFreelancerItem } from '../../types/clientWorkspace';

interface ConnectedFreelancersSidebarProps {
  clientName: string;
  clientAvatarUrl?: string | null;
  connections: ConnectedFreelancerItem[];
  selectedKey: string;
  onSelect: (item: ConnectedFreelancerItem) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  loading: boolean;
}

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'TB';
}

export function ConnectedFreelancersSidebar({
  clientName,
  clientAvatarUrl,
  connections,
  selectedKey,
  onSelect,
  searchQuery,
  onSearchChange,
  loading,
}: ConnectedFreelancersSidebarProps) {
  const q = searchQuery.trim().toLowerCase();
  const filtered = connections.filter((c) => {
    if (!q) return true;
    return (
      c.full_name.toLowerCase().includes(q) ||
      c.username.toLowerCase().includes(q) ||
      c.primary_skill.toLowerCase().includes(q) ||
      c.project_title.toLowerCase().includes(q) ||
      c.skills.some((s) => s.toLowerCase().includes(q))
    );
  });

  return (
    <aside className="flex h-full flex-col border-r border-slate-200 bg-white dark:border-[#242424] dark:bg-[#0A0A0A]">
      {/* Top Client Header */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-[#242424]">
        <div className="flex min-w-0 items-center gap-2.5">
          {clientAvatarUrl ? (
            <img
              src={clientAvatarUrl}
              alt={clientName}
              className="h-9 w-9 shrink-0 rounded-full object-cover ring-2 ring-[#B85CFF]/40"
            />
          ) : (
            <div className="tb-hero-gradient flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white">
              {getInitials(clientName)}
            </div>
          )}
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-slate-900 dark:text-white">{clientName}</p>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">Client Workspace</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <Link
            to="/client/profile"
            title="Profile"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 text-slate-600 hover:border-[#B85CFF] dark:border-[#242424] dark:text-zinc-300"
          >
            <UserCircle2 className="h-4 w-4" />
          </Link>
          <Link
            to="/client/settings"
            title="Settings"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 text-slate-600 hover:border-[#B85CFF] dark:border-[#242424] dark:text-zinc-300"
          >
            <Settings className="h-4 w-4" />
          </Link>
        </div>
      </div>

      {/* Search Bar */}
      <div className="border-b border-slate-200 px-3 py-2.5 dark:border-[#242424]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search freelancers or skills…"
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-8 pr-3 text-xs text-slate-900 placeholder-slate-400 focus:border-[#B85CFF] focus:outline-none dark:border-[#242424] dark:bg-[#151515] dark:text-white dark:placeholder-zinc-500"
          />
        </div>
      </div>

      {/* Connected Freelancers List */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-zinc-400">
            Loading connected freelancers…
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-6 text-center space-y-3">
            <p className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
              {connections.length === 0 ? 'No connected freelancers yet' : 'No matching freelancers'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              {connections.length === 0
                ? 'Invite a freelancer to one of your projects to start collaborating.'
                : 'Try searching by a different name or skill.'}
            </p>
            {connections.length === 0 && (
              <Link
                to="/app/explore"
                className="tb-hero-gradient inline-block rounded-xl px-4 py-2 text-xs font-semibold text-white"
              >
                Explore Freelancers
              </Link>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#1A1A1A]">
            {filtered.map((item) => {
              const key = `${item.project_id}:${item.freelancer_id}`;
              const active = key === selectedKey;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onSelect(item)}
                  className={`flex w-full items-start gap-3 px-4 py-3 text-left transition ${
                    active
                      ? 'bg-[#B85CFF]/10 dark:bg-[#1A1424]'
                      : 'hover:bg-slate-50 dark:hover:bg-[#121212]'
                  }`}
                >
                  <div className="relative shrink-0">
                    {item.avatar_url ? (
                      <img
                        src={item.avatar_url}
                        alt={item.full_name}
                        className="h-11 w-11 rounded-full object-cover"
                      />
                    ) : (
                      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-[#B85CFF] to-[#00C8F5] text-xs font-bold text-white">
                        {getInitials(item.full_name)}
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                        {item.full_name}
                      </p>
                      <span className="shrink-0 text-[10px] text-slate-400 dark:text-zinc-500">
                        {item.last_message_at
                          ? new Date(item.last_message_at).toLocaleDateString()
                          : ''}
                      </span>
                    </div>

                    <p className="truncate text-[11px] font-medium text-[#00C8F5]">
                      {item.primary_skill} • {item.project_title}
                    </p>

                    <div className="mt-1 flex items-center justify-between gap-2">
                      <p className="truncate text-[11px] text-slate-500 dark:text-zinc-400">
                        {item.last_message_preview || 'No messages yet — start chatting'}
                      </p>
                      {item.unread_count > 0 && (
                        <span className="flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded-full bg-[#EC45F5] px-1 text-[10px] font-bold text-white">
                          {item.unread_count}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
