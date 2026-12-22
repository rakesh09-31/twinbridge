import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, Loader2, MessageSquare, Search, Settings } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import {
  formatRelativeTime,
  MyNetworkStories,
  type StoryNetworkMember,
} from '../components/workspace/MyNetworkStories';
import { useAuth } from '../contexts/AuthContext';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  addStoryToHighlight,
  createNetworkStory,
  createStoryHighlight,
  deleteNetworkStory,
  fetchConnectedClients,
  fetchConversations,
  fetchFreelancerDashboard,
  fetchNetworkStories,
  fetchProfileFollowing,
  fetchStoryHighlights,
  markStoryViewed,
  respondToInvitation,
  type ConnectedClientItem,
} from '../services/api';
import type { ConversationSummary } from '../types/chat';
import type {
  NetworkStoryItem,
  StoryHighlightCollection,
} from '../types/clientWorkspace';
import type { FollowUserItem } from '../types/social';
import type { ExploreProjectItem, FreelancerDashboardResponse } from '../types/portal';
import { formatBudgetRange } from '../utils/format';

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

function formatConversationTimestamp(iso?: string | null): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const now = new Date();
  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  if (sameDay) {
    return dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  return formatRelativeTime(iso);
}

function sortConversationsByLatest(items: ConversationSummary[]): ConversationSummary[] {
  return [...items].sort((a, b) => {
    const aTs = a.last_message?.created_at || a.updated_at || a.created_at || '';
    const bTs = b.last_message?.created_at || b.updated_at || b.created_at || '';
    return bTs.localeCompare(aTs);
  });
}

function sortConnectionsByLatest(items: ConnectedClientItem[]): ConnectedClientItem[] {
  return [...items].sort((a, b) => {
    const aHas = a.has_messages ? 1 : 0;
    const bHas = b.has_messages ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    return (b.last_message_at || '').localeCompare(a.last_message_at || '');
  });
}

export function FreelancerDashboardPage() {
  const { user, profile, session } = useAuth();
  const navigate = useNavigate();
  const [dashboard, setDashboard] = useState<FreelancerDashboardResponse | null>(null);
  const [connections, setConnections] = useState<ConnectedClientItem[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [stories, setStories] = useState<NetworkStoryItem[]>([]);
  const [following, setFollowing] = useState<FollowUserItem[]>([]);
  const [highlights, setHighlights] = useState<StoryHighlightCollection[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [respondingId, setRespondingId] = useState<string | null>(null);

  const accessToken = session?.access_token || '';

  const loadDashboard = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const [connRes, data, convRes, storyRes, hlRes, folRes] = await Promise.all([
        fetchConnectedClients(accessToken),
        fetchFreelancerDashboard(accessToken).catch(() => null),
        fetchConversations(accessToken).catch(() => []),
        fetchNetworkStories(accessToken).catch(() => ({ stories: [] })),
        fetchStoryHighlights(accessToken).catch(() => ({ highlights: [] })),
        user?.id
          ? fetchProfileFollowing(accessToken, user.id).catch(() => ({ users: [] }))
          : Promise.resolve({ users: [] }),
      ]);
      setConnections(sortConnectionsByLatest(connRes.connections || []));
      if (data) setDashboard(data);
      setConversations(sortConversationsByLatest(Array.isArray(convRes) ? convRes : []));
      setStories(storyRes.stories || []);
      setHighlights(hlRes.highlights || []);
      setFollowing(folRes.users || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your connections.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, user?.id]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  // Real-time update: resort Recent Chats immediately when a new message arrives
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !user?.id) return;
    const channel = supabase
      .channel(`freelancer-home-messages-${user.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        (payload) => {
          const msg = payload.new as {
            id?: string;
            conversation_id?: string;
            content?: string;
            created_at?: string;
            sender_id?: string;
            sender_type?: string;
            message_type?: string;
          };
          if (!msg?.conversation_id) return;
          setConversations((prev) => {
            const idx = prev.findIndex((c) => c.id === msg.conversation_id);
            if (idx === -1) return prev;
            const next = [...prev];
            const target = next[idx];
            const isIncoming = Boolean(msg.sender_id && msg.sender_id !== user.id);
            next[idx] = {
              ...target,
              updated_at: msg.created_at || new Date().toISOString(),
              unread_count: isIncoming ? (target.unread_count || 0) + 1 : target.unread_count,
              last_message: {
                id: msg.id || `rt-${Date.now()}`,
                sender_id: msg.sender_id || null,
                sender_type: (msg.sender_type || 'client') as NonNullable<ConversationSummary['last_message']>['sender_type'],
                content: String(msg.content || ''),
                message_type: (msg.message_type || 'text') as NonNullable<ConversationSummary['last_message']>['message_type'],
                created_at: msg.created_at || new Date().toISOString(),
              },
            };
            return sortConversationsByLatest(next);
          });
        },
      )
      .subscribe();

    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [user?.id]);

  // Real-time update: refresh stories when published or deleted
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !accessToken) return;
    const channel = supabase
      .channel(`freelancer-home-stories-${user?.id || 'anon'}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'network_stories' },
        () => {
          void fetchNetworkStories(accessToken)
            .then((res) => setStories(res.stories || []))
            .catch(() => {});
        },
      )
      .subscribe();

    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [accessToken, user?.id]);

  const handleInvitationAction = async (projectId: string, action: 'accepted' | 'declined') => {
    if (!accessToken) return;
    setRespondingId(projectId);
    setError(null);
    try {
      await respondToInvitation(accessToken, projectId, action);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to respond to invitation.');
    } finally {
      setRespondingId(null);
    }
  };

  const freelancerName =
    profile?.full_name || (user?.user_metadata?.full_name as string | undefined) || 'Freelancer';
  const username = profile?.username || (user?.user_metadata?.username as string | undefined) || 'freelancer';
  const primarySkill =
    profile?.primary_skill ||
    dashboard?.primary_skill ||
    (user?.user_metadata?.primary_skill as string | undefined) ||
    'Creator';

  // Deduplicated network members: ALL accepted connections + ALL following + ALL conversation participants
  const storyNetworkMembers = useMemo<StoryNetworkMember[]>(() => {
    const map = new Map<string, StoryNetworkMember>();
    for (const c of connections) {
      if (!c.client_id || c.client_id === user?.id || map.has(c.client_id)) continue;
      map.set(c.client_id, {
        id: c.client_id,
        username: c.username,
        fullName: c.full_name,
        avatarUrl: c.avatar_url,
        primarySkill: 'Client',
      });
    }
    for (const f of following) {
      if (!f.id || f.id === user?.id || map.has(f.id)) continue;
      map.set(f.id, {
        id: f.id,
        username: f.username,
        fullName: f.full_name,
        avatarUrl: f.avatar_url,
        primarySkill: f.primary_skill,
      });
    }
    for (const conv of conversations) {
      for (const p of conv.participants || []) {
        if (!p.user_id || p.user_id === user?.id || map.has(p.user_id)) continue;
        map.set(p.user_id, {
          id: p.user_id,
          username: p.username || p.user_id.slice(0, 8),
          fullName: p.full_name || p.username || 'Connection',
          avatarUrl: p.avatar_url || null,
          primarySkill: p.role === 'client' ? 'Client' : 'Freelancer',
        });
      }
    }
    for (const proj of dashboard?.assigned_projects || []) {
      const cp = (proj as ExploreProjectItem).client_profile;
      if (!cp?.id || cp.id === user?.id || map.has(cp.id)) continue;
      map.set(cp.id, {
        id: cp.id,
        username: cp.username || cp.id.slice(0, 8),
        fullName: cp.full_name || cp.username || 'Client',
        avatarUrl: cp.avatar_url || null,
        primarySkill: 'Client',
      });
    }
    return Array.from(map.values());
  }, [connections, conversations, dashboard?.assigned_projects, following, user?.id]);

  const handleOpenClientChat = (item: ConnectedClientItem) => {
    navigate(
      `/freelancer/workspace/${encodeURIComponent(item.username)}?clientId=${encodeURIComponent(item.client_id)}&projectId=${encodeURIComponent(item.project_id)}`,
    );
  };

  const handleCreateStory = async (caption: string, file: File | null) => {
    if (!accessToken) return;
    await createNetworkStory(accessToken, caption, file);
    const updated = await fetchNetworkStories(accessToken).catch(() => ({ stories: [] }));
    setStories(updated.stories || []);
  };

  const handleDeleteStory = async (storyId: string) => {
    if (!accessToken) return;
    await deleteNetworkStory(accessToken, storyId);
    const updated = await fetchNetworkStories(accessToken).catch(() => ({ stories: [] }));
    setStories(updated.stories || []);
  };

  const handleAddToHighlight = async (storyId: string, highlightId: string) => {
    if (!accessToken) return;
    await addStoryToHighlight(accessToken, highlightId, storyId);
    const hlRes = await fetchStoryHighlights(accessToken).catch(() => ({ highlights: [] }));
    setHighlights(hlRes.highlights || []);
  };

  const handleCreateHighlightWithStory = async (title: string, storyId: string) => {
    if (!accessToken) return;
    await createStoryHighlight(accessToken, title, storyId);
    const hlRes = await fetchStoryHighlights(accessToken).catch(() => ({ highlights: [] }));
    setHighlights(hlRes.highlights || []);
  };

  const handleMarkViewed = (storyId: string) => {
    if (!accessToken) return;
    setStories((prev) =>
      prev.map((s) => (s.id === storyId ? { ...s, viewed_by_me: true } : s)),
    );
    void markStoryViewed(accessToken, storyId).catch(() => {});
  };

  const filteredConnections = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return connections;
    return connections.filter((c) => {
      const hay = [c.full_name, c.username, c.project_title, c.last_message_preview]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [connections, search]);

  return (
    <PortalLayout portalRole="freelancer" wide>
      {/* A. Welcome Banner — Unified with Client Home */}
      <section className="tb-hero-gradient tb-neon-glow flex flex-wrap items-center justify-between gap-4 rounded-3xl p-5 text-white shadow-lg sm:p-6">
        <div className="flex min-w-0 items-center gap-3.5">
          {profile?.avatar_url ? (
            <img
              src={profile.avatar_url}
              alt={freelancerName}
              className="h-14 w-14 shrink-0 rounded-full object-cover ring-2 ring-white/50"
            />
          ) : (
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-white/20 text-sm font-bold text-white ring-2 ring-white/40">
              {getInitials(freelancerName)}
            </div>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold tracking-tight text-white sm:text-2xl">
              Welcome back, <span className="font-extrabold">@{username}</span>
            </h1>
            <p className="mt-0.5 text-xs text-white/90 sm:text-[13px]">
              {freelancerName} • {primarySkill}
              {dashboard
                ? ` • ${dashboard.active_projects_count} active projects • ${dashboard.pending_invitations_count} invitations`
                : ' • Stay connected with your clients.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/app/notifications"
            title="Notifications"
            aria-label="Notifications"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-white/15 text-white backdrop-blur transition hover:bg-white/25"
          >
            <Bell className="h-4 w-4" />
          </Link>
          <Link
            to="/freelancer/settings"
            title="Settings"
            aria-label="Settings"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-white/15 text-white backdrop-blur transition hover:bg-white/25"
          >
            <Settings className="h-4 w-4" />
          </Link>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs font-medium text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="rounded-full border border-rose-400/50 bg-rose-500/20 px-3 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/30"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-12 text-xs text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading your network…
        </div>
      ) : error ? null : (
        <>
          {/* B. YOUR NETWORK — Instagram-Style Stories Row (Hidden Scrollbar) */}
          <MyNetworkStories
            currentUser={{
              id: user?.id || '',
              fullName: freelancerName,
              username,
              avatarUrl: profile?.avatar_url,
            }}
            stories={stories}
            networkMembers={storyNetworkMembers}
            highlights={highlights}
            onCreateStory={handleCreateStory}
            onMarkViewed={handleMarkViewed}
            onDeleteStory={handleDeleteStory}
            onAddToHighlight={handleAddToHighlight}
            onCreateHighlightWithStory={handleCreateHighlightWithStory}
          />

          {/* Pending Invitations (if any) */}
          {(dashboard?.pending_invitations.length ?? 0) > 0 && (
            <section aria-label="Pending Invitations" className="space-y-2.5">
              <h2 className="px-1 text-sm font-bold text-slate-900 dark:text-white">
                Pending Invitations ({dashboard?.pending_invitations.length})
              </h2>
              <div className="space-y-2.5">
                {dashboard?.pending_invitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#B85CFF]/40 bg-white p-4 dark:bg-[#101010]"
                  >
                    <div>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">
                        {inv.project?.project_title || `Project ${inv.project_id}`}
                      </p>
                      {inv.project && (
                        <p className="text-xs text-slate-500 dark:text-[#A5A5A5]">
                          {formatBudgetRange(inv.project.budget_min, inv.project.budget_max, inv.project.currency)}
                        </p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={respondingId === inv.project_id}
                        onClick={() => void handleInvitationAction(inv.project_id, 'accepted')}
                        className="rounded-full bg-[#B85CFF] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#EC45F5] disabled:opacity-50"
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        disabled={respondingId === inv.project_id}
                        onClick={() => void handleInvitationAction(inv.project_id, 'declined')}
                        className="rounded-full border border-[#242424] bg-[#151515] px-3.5 py-1.5 text-xs font-semibold text-slate-300 disabled:opacity-50"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* C. MY CONNECTIONS — All Accepted Clients Enriched with Latest Chat */}
          <section aria-label="My Connections" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  My Connections ({connections.length})
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-[#A5A5A5]">
                  All accepted client connections. Open profiles or continue conversations.
                </p>
              </div>
              <Link
                to="/freelancer/messages"
                className="text-xs font-semibold text-[#B85CFF] hover:underline"
              >
                All Chats →
              </Link>
            </div>

            {/* Search Connections */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search connections by name, @username, or project…"
                className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-xs text-slate-900 placeholder-slate-400 focus:border-[#B85CFF] focus:outline-none dark:border-[#242424] dark:bg-[#101010] dark:text-white dark:placeholder-zinc-500"
              />
            </div>

            {filteredConnections.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-8 text-center dark:border-[#242424] dark:bg-[#101010]">
                <MessageSquare className="mx-auto h-6 w-6 text-[#B85CFF]" />
                <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-white">
                  {connections.length === 0 ? 'No connections yet' : 'No matching connections'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                  {connections.length === 0
                    ? 'Discover clients in Explore or accept a project invitation to build your network.'
                    : 'Try another name, username, or project.'}
                </p>
                {connections.length === 0 && (
                  <Link
                    to="/app/explore"
                    className="tb-hero-gradient mt-4 inline-block rounded-full px-5 py-2 text-xs font-semibold text-white"
                  >
                    Explore Clients
                  </Link>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredConnections.map((item) => (
                  <Link
                    key={`${item.project_id}:${item.client_id}`}
                    to={`/app/freelancers/${encodeURIComponent(item.username)}`}
                    className="flex items-center gap-3.5 rounded-2xl border border-slate-200 bg-white px-4 py-3.5 shadow-xs transition duration-200 hover:border-[#B85CFF]/55 hover:bg-purple-500/[0.03] hover:shadow-sm dark:border-[#242424] dark:bg-[#101010] dark:hover:bg-[#B85CFF]/[0.06]"
                  >
                    {item.avatar_url ? (
                      <img
                        src={item.avatar_url}
                        alt={item.full_name}
                        className="h-12 w-12 shrink-0 rounded-full object-cover ring-1 ring-slate-200 dark:ring-[#2A2A2A]"
                      />
                    ) : (
                      <div className="tb-hero-gradient flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white">
                        {getInitials(item.full_name)}
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                          {item.full_name}
                        </p>
                        {item.last_message_at && (
                          <span className="shrink-0 text-[11px] font-medium text-slate-400 dark:text-zinc-500">
                            {formatConversationTimestamp(item.last_message_at)}
                          </span>
                        )}
                      </div>

                      <p className="truncate text-xs text-[#00C8F5]">
                        @{item.username} • {item.project_title}
                      </p>

                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
                        <span className="truncate">
                          {item.last_message_preview
                            ? `"${item.last_message_preview}"`
                            : `No messages yet • Project: ${item.project_title}`}
                        </span>
                        <div className="flex shrink-0 items-center gap-2">
                          {item.unread_count > 0 && (
                            <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#EC45F5] px-1 text-[10px] font-bold text-white">
                              {item.unread_count}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleOpenClientChat(item);
                            }}
                            className="inline-flex items-center gap-1 rounded-full border border-[#B85CFF]/50 bg-[#B85CFF]/15 px-3 py-1 text-[10px] font-semibold text-[#B85CFF] transition hover:bg-[#B85CFF]/25"
                          >
                            <MessageSquare className="h-3 w-3" />
                            Message
                          </button>
                        </div>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </PortalLayout>
  );
}
