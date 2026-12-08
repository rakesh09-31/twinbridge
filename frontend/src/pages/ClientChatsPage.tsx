import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Loader2, Search, Star } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import { fetchConnectedFreelancers } from '../services/api';
import type { ConnectedFreelancerItem } from '../types/clientWorkspace';

type ChatFilter = 'all' | 'unread' | 'favourites';

function getInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'TB'
  );
}

export function ClientChatsPage() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const accessToken = session?.access_token || '';

  const [connections, setConnections] = useState<ConnectedFreelancerItem[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ChatFilter>('all');
  const [favourites, setFavourites] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadChats = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetchConnectedFreelancers(accessToken);
      setConnections(res.connections || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load connected chats.');
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void loadChats();
  }, [loadChats]);

  const uniqueNetwork = useMemo(() => {
    const seen = new Set<string>();
    return connections.filter((c) => {
      if (seen.has(c.freelancer_id)) return false;
      seen.add(c.freelancer_id);
      return true;
    });
  }, [connections]);

  const filteredChats = useMemo(() => {
    const q = search.trim().toLowerCase();
    return connections.filter((item) => {
      const key = `${item.project_id}:${item.freelancer_id}`;
      if (filter === 'unread' && item.unread_count <= 0) return false;
      if (filter === 'favourites' && !favourites[key]) return false;
      if (!q) return true;
      return (
        item.full_name.toLowerCase().includes(q) ||
        item.username.toLowerCase().includes(q) ||
        item.primary_skill.toLowerCase().includes(q) ||
        item.project_title.toLowerCase().includes(q)
      );
    });
  }, [connections, favourites, filter, search]);

  const toggleFav = (key: string) => {
    setFavourites((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <PortalLayout portalRole="client" wide title="Chats" subtitle="Your connected freelancers & active workspaces">
      <div className="space-y-5">
        {/* Search or start a new chat */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search connected freelancers or start a chat…"
            className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-xs text-slate-900 placeholder-slate-400 focus:border-[#B85CFF] focus:outline-none dark:border-[#242424] dark:bg-[#101010] dark:text-white dark:placeholder-zinc-500"
          />
        </div>

        {/* My Network — Horizontal Connected Freelancer Avatars -> Profile */}
        <section aria-label="My Network" className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              My Network ({uniqueNetwork.length})
            </h2>
            <Link to="/app/explore?tab=freelancers" className="text-xs font-semibold text-[#00C8F5] hover:underline">
              Find more
            </Link>
          </div>

          {uniqueNetwork.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-4 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-zinc-400">
              No accepted freelancer connections yet. Explore freelancers and send a project invitation.
            </div>
          ) : (
            <div className="flex gap-4 overflow-x-auto pb-2">
              {uniqueNetwork.map((person) => (
                <Link
                  key={person.freelancer_id}
                  to={`/app/freelancers/${encodeURIComponent(person.username)}`}
                  className="group flex w-20 shrink-0 flex-col items-center text-center"
                >
                  <div className="relative">
                    {person.avatar_url ? (
                      <img
                        src={person.avatar_url}
                        alt={person.full_name}
                        className="h-14 w-14 rounded-full object-cover ring-2 ring-[#B85CFF]/60 transition group-hover:scale-105"
                      />
                    ) : (
                      <div className="tb-hero-gradient flex h-14 w-14 items-center justify-center rounded-full text-xs font-bold text-white ring-2 ring-[#B85CFF]/60 transition group-hover:scale-105">
                        {getInitials(person.full_name)}
                      </div>
                    )}
                    <span
                      title="Connected"
                      className="absolute bottom-0 right-0 flex h-4 w-4 items-center justify-center rounded-full bg-[#050505] text-emerald-400"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    </span>
                  </div>
                  <span className="mt-1.5 w-full truncate text-[11px] font-semibold text-slate-900 dark:text-white">
                    {person.full_name.split(' ')[0]}
                  </span>
                  <span className="w-full truncate text-[10px] text-zinc-400">@{person.username}</span>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* All / Unread / Favourites Filter Pills */}
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'unread', label: 'Unread' },
              { id: 'favourites', label: 'Favourites' },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilter(pill.id)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                filter === pill.id
                  ? 'bg-gradient-to-r from-[#B85CFF] to-[#EC45F5] text-white'
                  : 'border border-slate-200 bg-white text-slate-600 hover:text-slate-900 dark:border-[#242424] dark:bg-[#101010] dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-2xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* Connected Freelancer Conversation Rows */}
        {loading ? (
          <div className="flex items-center justify-center py-12 text-xs text-zinc-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading chats…
          </div>
        ) : filteredChats.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-zinc-400">
            No conversations match this filter.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 overflow-hidden rounded-3xl border border-slate-200 bg-white dark:divide-[#1D1D1D] dark:border-[#242424] dark:bg-[#101010]">
            {filteredChats.map((item) => {
              const key = `${item.project_id}:${item.freelancer_id}`;
              const isFav = Boolean(favourites[key]);
              return (
                <div
                  key={key}
                  onClick={() =>
                    navigate(
                      `/client/workspace/${encodeURIComponent(item.username)}?projectId=${encodeURIComponent(item.project_id)}`,
                    )
                  }
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      navigate(
                        `/client/workspace/${encodeURIComponent(item.username)}?projectId=${encodeURIComponent(item.project_id)}`,
                      );
                    }
                  }}
                  className="flex cursor-pointer items-center gap-3 px-4 py-3.5 transition hover:bg-slate-50 dark:hover:bg-[#151515]"
                >
                  {item.avatar_url ? (
                    <img
                      src={item.avatar_url}
                      alt={item.full_name}
                      className="h-12 w-12 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#B85CFF] to-[#00C8F5] text-xs font-bold text-white">
                      {getInitials(item.full_name)}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                          {item.full_name}
                        </p>
                        <span className="truncate text-[11px] text-[#00C8F5]">@{item.username}</span>
                      </div>
                      <span className="shrink-0 text-[11px] text-slate-400 dark:text-zinc-500">
                        {item.last_message_at
                          ? new Date(item.last_message_at).toLocaleDateString()
                          : ''}
                      </span>
                    </div>

                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <p className="truncate text-xs text-slate-500 dark:text-zinc-400">
                        {item.last_message_preview || `${item.project_title} • Tap to open collaboration workspace`}
                      </p>
                      <div className="flex shrink-0 items-center gap-2">
                        {item.unread_count > 0 && (
                          <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#EC45F5] px-1.5 text-[10px] font-bold text-white">
                            {item.unread_count}
                          </span>
                        )}
                        <button
                          type="button"
                          aria-label={isFav ? 'Remove favourite' : 'Mark favourite'}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFav(key);
                          }}
                          className={`rounded-full p-1 transition ${
                            isFav ? 'text-amber-400' : 'text-zinc-500 hover:text-amber-300'
                          }`}
                        >
                          <Star className={`h-4 w-4 ${isFav ? 'fill-amber-400' : ''}`} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </PortalLayout>
  );
}
