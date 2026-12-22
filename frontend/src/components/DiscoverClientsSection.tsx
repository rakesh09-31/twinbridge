import { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, Loader2, MapPin, MessageSquare, Search, UserPlus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useNavigate } from 'react-router-dom';
import { createOrGetDirectConversation, discoverClients, followMember, unfollowMember } from '../services/api';
import type { DiscoverClientProfile } from '../types/portal';
import { formatBudgetRange, formatDateShort } from '../utils/format';

function getInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'CL'
  );
}

interface DiscoverClientsSectionProps {
  externalSearch?: string;
  externalCategory?: string;
}

export function DiscoverClientsSection({
  externalSearch = '',
  externalCategory = 'all',
}: DiscoverClientsSectionProps) {
  const { session } = useAuth();
  const navigate = useNavigate();
  const [clients, setClients] = useState<DiscoverClientProfile[]>([]);
  const [messagingId, setMessagingId] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [pageSize] = useState(24);
  const [loadingMore, setLoadingMore] = useState(false);
  const [search, setSearch] = useState(externalSearch);
  const [category, setCategory] = useState(externalCategory);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [followingMap, setFollowingMap] = useState<Record<string, boolean>>({});
  const [followBusyId, setFollowBusyId] = useState<string | null>(null);

  useEffect(() => {
    setSearch(externalSearch);
  }, [externalSearch]);

  useEffect(() => {
    setCategory(externalCategory);
  }, [externalCategory]);

  const loadClients = useCallback(async (offset = 0, append = false) => {
    if (!session?.access_token) return;
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await discoverClients(session.access_token, {
        search,
        category: category !== 'all' ? category : undefined,
        limit: pageSize,
        offset,
      });
      setTotal(res.total || 0);
      setClients((prev) => {
        const incoming = res.clients || [];
        if (!append) {
          const seen = new Set<string>();
          return incoming.filter((c) => {
            if (!c.id || seen.has(c.id)) return false;
            seen.add(c.id);
            return true;
          });
        }
        const merged = new Map<string, DiscoverClientProfile>();
        for (const item of prev) merged.set(item.id, item);
        for (const item of incoming) merged.set(item.id, item);
        return Array.from(merged.values());
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load discoverable clients.');
    } finally {
      if (append) setLoadingMore(false);
      else setLoading(false);
    }
  }, [category, pageSize, search, session?.access_token]);

  useEffect(() => {
    void loadClients(0, false);
  }, [loadClients]);

  const categories = useMemo(() => {
    const set = new Set<string>(['all']);
    for (const c of clients) {
      for (const p of c.public_projects || []) {
        if (p.category && p.category.trim()) set.add(p.category.trim());
      }
    }
    return Array.from(set);
  }, [clients]);

  const handleToggleFollow = async (clientId: string) => {
    if (!session?.access_token || followBusyId) return;
    setFollowBusyId(clientId);
    try {
      const currentlyFollowing = Boolean(followingMap[clientId]);
      const res = currentlyFollowing
        ? await unfollowMember(session.access_token, clientId)
        : await followMember(session.access_token, clientId);
      setFollowingMap((prev) => ({ ...prev, [clientId]: res.following }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update follow status.');
    } finally {
      setFollowBusyId(null);
    }
  };

  return (
    <section aria-label="Discover Clients" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Discover Clients & Expectations ({clients.length})
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-[#A5A5A5]">
            Explore actual client profiles and review their publicly shared project requirements.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-slate-200 bg-white p-3 dark:border-[#242424] dark:bg-[#101010]">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by client name, project title, or skill..."
            aria-label="Search discoverable clients"
            className="w-full rounded-full border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 outline-none focus:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
          />
        </div>
        <select
          aria-label="Filter clients by project category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-900 outline-none focus:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
        >
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat === 'all' ? 'All Categories' : cat}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadClients(0, false)}
            className="rounded-full border border-rose-400/50 bg-rose-500/20 px-3 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/30"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-10 text-xs text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading clients...
        </div>
      ) : error && clients.length === 0 ? null : clients.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-zinc-400">
          No matching clients found. Try adjusting your search or category filter.
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {clients.map((client) => {
            const name = client.full_name || client.username || 'Client';
            const isExpanded = expandedId === client.id;
            const isFollowing = Boolean(followingMap[client.id]);
            const publicProjects = client.public_projects || [];

            return (
              <article
                key={client.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition duration-200 hover:border-[#B85CFF]/60 hover:bg-purple-500/[0.025] hover:shadow-md dark:border-[#242424] dark:bg-[#101010] dark:hover:bg-[#B85CFF]/[0.05]"
              >
                <div className="space-y-3">
                  {/* Header */}
                  <div className="flex items-start gap-3">
                    {client.avatar_url ? (
                      <img
                        src={client.avatar_url}
                        alt={name}
                        className="h-12 w-12 shrink-0 rounded-full object-cover ring-1 ring-slate-200 dark:ring-[#2A2A2A]"
                      />
                    ) : (
                      <div className="tb-hero-gradient flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white">
                        {getInitials(name)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">{name}</h3>
                      {client.username && (
                        <p className="truncate text-xs text-[#00C8F5]">@{client.username}</p>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
                        {client.company_name && (
                          <span className="inline-flex items-center gap-1">
                            <Building2 className="h-3 w-3 text-[#B85CFF]" />
                            {client.company_name}
                            {client.industry ? ` • ${client.industry}` : ''}
                          </span>
                        )}
                        {client.location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3 w-3" /> {client.location}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Bio / description */}
                  {(client.bio || client.company_description) && (
                    <p className="line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
                      {client.bio || client.company_description}
                    </p>
                  )}

                  {/* Interests / Skills */}
                  {client.skills && client.skills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {client.skills.slice(0, 6).map((skill) => (
                        <span
                          key={skill}
                          className="rounded-full bg-[#B85CFF]/15 px-2.5 py-0.5 text-[10px] font-semibold text-[#B85CFF]"
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Public Project Expectations */}
                  {publicProjects.length > 0 ? (
                    <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-[#242424] dark:bg-[#151515]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#00C8F5]">
                          Looking For ({publicProjects.length} public brief{publicProjects.length === 1 ? '' : 's'})
                        </span>
                        {publicProjects.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : client.id)}
                            className="text-[10px] font-semibold text-[#B85CFF] hover:underline"
                          >
                            {isExpanded ? 'Show less' : 'View all'}
                          </button>
                        )}
                      </div>

                      {(isExpanded ? publicProjects : publicProjects.slice(0, 1)).map((proj) => (
                        <div key={proj.id} className="space-y-1 border-t border-slate-200 pt-2 first:border-t-0 first:pt-0 dark:border-[#242424]">
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                              {proj.project_title}
                            </p>
                            {proj.category && (
                              <span className="shrink-0 rounded-full bg-[#00C8F5]/15 px-2 py-0.5 text-[10px] font-semibold text-[#00C8F5]">
                                {proj.category}
                              </span>
                            )}
                          </div>
                          <p className="line-clamp-2 text-[11px] text-slate-600 dark:text-zinc-300">
                            {proj.description}
                          </p>
                          {proj.requirements && proj.requirements.length > 0 && (
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-slate-600 dark:text-zinc-300">
                              {proj.requirements.slice(0, isExpanded ? 8 : 3).map((req) => (
                                <li key={req.id}>{req.requirement_title}</li>
                              ))}
                            </ul>
                          )}
                          <p className="text-[10px] text-slate-500 dark:text-zinc-400">
                            {formatBudgetRange(proj.budget_min, proj.budget_max, proj.currency)}
                            {proj.deadline ? ` • Due ${formatDateShort(proj.deadline)}` : ''}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="rounded-xl border border-dashed border-slate-200 px-3 py-2 text-[11px] text-slate-500 dark:border-[#242424] dark:text-zinc-400">
                      No public project requirements shared yet.
                    </p>
                  )}
                </div>

                {/* Actions */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-[#242424]">
                  <button
                    type="button"
                    disabled={followBusyId === client.id}
                    onClick={() => void handleToggleFollow(client.id)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-semibold transition disabled:opacity-50 ${
                      isFollowing
                        ? 'border border-[#B85CFF]/50 bg-[#B85CFF]/15 text-[#B85CFF]'
                        : 'tb-hero-gradient text-white'
                    }`}
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {isFollowing ? 'Following' : 'Follow / Connect'}
                  </button>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={messagingId === client.id}
                      onClick={async () => {
                        if (!session?.access_token) return;
                        setMessagingId(client.id);
                        setError(null);
                        try {
                          const res = await createOrGetDirectConversation(session.access_token, client.id);
                          navigate(`/freelancer/messages?direct=${encodeURIComponent(res.conversation.id)}`);
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Unable to open direct chat.');
                        } finally {
                          setMessagingId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-[#00C8F5]/45 bg-[#00C8F5]/10 px-3 py-1.5 text-[11px] font-semibold text-[#0086A8] transition hover:bg-[#00C8F5]/20 disabled:opacity-50 dark:text-[#00C8F5]"
                    >
                      <MessageSquare className="h-3 w-3" />
                      {messagingId === client.id ? 'Opening…' : 'Message'}
                    </button>
                    {client.username && (
                      <Link
                        to={`/app/freelancers/${encodeURIComponent(client.username)}`}
                        className="rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-[11px] font-semibold text-slate-800 transition hover:border-[#B85CFF]/60 dark:border-[#242424] dark:bg-[#151515] dark:text-zinc-200"
                      >
                        View Profile
                      </Link>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {!loading && clients.length < total && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadClients(clients.length, true)}
            className="rounded-full border border-[#B85CFF]/50 bg-[#B85CFF]/15 px-5 py-2 text-xs font-semibold text-[#B85CFF] transition hover:bg-[#B85CFF]/25 disabled:opacity-50"
          >
            {loadingMore ? 'Loading more…' : `Load more clients (${total - clients.length} remaining)`}
          </button>
        </div>
      )}
    </section>
  );
}
