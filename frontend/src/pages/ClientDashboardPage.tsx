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
  fetchConnectedFreelancers,
  fetchNetworkStories,
  fetchProfileFollowing,
  fetchStoryHighlights,
  markStoryViewed,
} from '../services/api';
import type {
  ConnectedFreelancerItem,
  NetworkStoryItem,
  StoryHighlightCollection,
} from '../types/clientWorkspace';
import type { FollowUserItem } from '../types/social';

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

function sortByRecentChat(items: ConnectedFreelancerItem[]): ConnectedFreelancerItem[] {
  return [...items].sort((a, b) => {
    const aHas = a.has_messages ? 1 : a.last_message_preview ? 1 : 0;
    const bHas = b.has_messages ? 1 : b.last_message_preview ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    const aTs = a.last_message_at || '';
    const bTs = b.last_message_at || '';
    if (aTs !== bTs) return bTs.localeCompare(aTs);
    const byUser = (a.username || '').localeCompare(b.username || '');
    if (byUser !== 0) return byUser;
    return (a.project_id || '').localeCompare(b.project_id || '');
  });
}

export function ClientDashboardPage() {
  const { user, profile, session } = useAuth();
  const navigate = useNavigate();
  const accessToken = session?.access_token || '';

  const [connections, setConnections] = useState<ConnectedFreelancerItem[]>([]);
  const [following, setFollowing] = useState<FollowUserItem[]>([]);
  const [stories, setStories] = useState<NetworkStoryItem[]>([]);
  const [highlights, setHighlights] = useState<StoryHighlightCollection[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHome = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const [connRes, storyRes, hlRes, folRes] = await Promise.all([
        fetchConnectedFreelancers(accessToken),
        fetchNetworkStories(accessToken).catch(() => ({ stories: [] })),
        fetchStoryHighlights(accessToken).catch(() => ({ highlights: [] })),
        user?.id
          ? fetchProfileFollowing(accessToken, user.id).catch(() => ({ users: [] }))
          : Promise.resolve({ users: [] }),
      ]);
      setConnections(sortByRecentChat(connRes.connections || []));
      setStories(storyRes.stories || []);
      setHighlights(hlRes.highlights || []);
      setFollowing(folRes.users || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your network.');
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void loadHome();
  }, [loadHome]);

  // Real-time update: move freelancer to top immediately when any message is sent or received
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !user?.id) return;
    const channel = supabase
      .channel(`client-home-messages-${user.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        (payload) => {
          const msg = payload.new as {
            conversation_id?: string;
            content?: string;
            created_at?: string;
            sender_id?: string;
          };
          if (!msg?.conversation_id) return;
          setConnections((prev) => {
            const idx = prev.findIndex((c) => c.conversation_id === msg.conversation_id);
            if (idx === -1) return prev;
            const next = [...prev];
            const target = next[idx];
            next[idx] = {
              ...target,
              has_messages: true,
              last_message_preview: String(msg.content || '').slice(0, 120),
              last_message_at: msg.created_at || new Date().toISOString(),
              unread_count:
                msg.sender_id && msg.sender_id !== user.id
                  ? target.unread_count + 1
                  : target.unread_count,
            };
            return sortByRecentChat(next);
          });
        },
      )
      .subscribe();

    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [user?.id]);

  // Real-time update: automatically highlight/reset story circles when stories are published or deleted
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !accessToken) return;
    const channel = supabase
      .channel(`client-home-stories-${user?.id || 'anon'}`)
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

  const storyNetworkMembers = useMemo<StoryNetworkMember[]>(() => {
    const map = new Map<string, StoryNetworkMember>();
    for (const f of following) {
      if (!f.id) continue;
      map.set(f.id, {
        id: f.id,
        username: f.username,
        fullName: f.full_name,
        avatarUrl: f.avatar_url,
        primarySkill: f.primary_skill,
      });
    }
    for (const c of connections) {
      if (!c.freelancer_id || map.has(c.freelancer_id)) continue;
      map.set(c.freelancer_id, {
        id: c.freelancer_id,
        username: c.username,
        fullName: c.full_name,
        avatarUrl: c.avatar_url,
        primarySkill: c.primary_skill,
      });
    }
    return Array.from(map.values());
  }, [connections, following]);

  const clientName =
    profile?.full_name || (user?.user_metadata?.full_name as string | undefined) || 'Client';
  const username =
    profile?.username || (user?.user_metadata?.username as string | undefined) || 'client';

  const filteredConnections = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = sortByRecentChat(connections);
    if (!q) return sorted;
    return sorted.filter(
      (c) =>
        c.full_name.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q) ||
        c.primary_skill.toLowerCase().includes(q) ||
        (c.skills || []).some((s) => s.toLowerCase().includes(q)) ||
        c.project_title.toLowerCase().includes(q),
    );
  }, [connections, search]);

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

  return (
    <PortalLayout portalRole="client" wide>
      {/* A. Welcome Banner with Gradient-Highlighted Username */}
      <section className="relative overflow-hidden flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#242424] dark:bg-[#101010]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-16 -top-16 h-40 w-40 rounded-full bg-gradient-to-tr from-[#A66AFF]/15 via-[#D65CF5]/10 to-[#00C8F5]/15 blur-3xl dark:from-[#A66AFF]/20 dark:via-[#D65CF5]/12 dark:to-[#00C8F5]/18"
        />

        <div className="relative z-10 flex min-w-0 items-center gap-3.5">
          {profile?.avatar_url ? (
            <img
              src={profile.avatar_url}
              alt={clientName}
              className="h-14 w-14 shrink-0 rounded-full object-cover ring-2 ring-[#B85CFF]/50"
            />
          ) : (
            <div className="tb-hero-gradient flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white shadow-sm">
              {getInitials(clientName)}
            </div>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
              Welcome back,{' '}
              <span className="tb-gradient-text tb-welcome-glow font-extrabold">
                @{username}
              </span>
            </h1>
            <p className="mt-0.5 text-xs text-slate-500 sm:text-[13px] dark:text-[#A5A5A5]">
              {clientName} • Your network is growing. Stay connected with your freelancers.
            </p>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2">
          <Link
            to="/app/notifications"
            title="Notifications"
            aria-label="Notifications"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
          >
            <Bell className="h-4 w-4" />
          </Link>
          <Link
            to="/client/settings"
            title="Settings"
            aria-label="Settings"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
          >
            <Settings className="h-4 w-4" />
          </Link>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs font-medium text-rose-200"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-12 text-xs text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading your network…
        </div>
      ) : (
        <>
          {/* B. MY NETWORK — Instagram-Style Stories Row (Hidden Scrollbar) */}
          <MyNetworkStories
            currentUser={{
              id: user?.id || '',
              fullName: clientName,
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

          {/* C. YOUR CONNECTIONS — Clean List Sorted by Most Recent Chat */}
          <section aria-label="Your Connections" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Your Connections ({connections.length})
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-[#A5A5A5]">
                  People in your professional network. Connect, explore profiles and continue conversations.
                </p>
              </div>
              <Link
                to="/app/explore?tab=freelancers"
                className="text-xs font-semibold text-[#B85CFF] hover:underline"
              >
                Explore Freelancers →
              </Link>
            </div>

            {/* Search Connections */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search connections by name, @username, or skill…"
                className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-xs text-slate-900 placeholder-slate-400 focus:border-[#B85CFF] focus:outline-none dark:border-[#242424] dark:bg-[#101010] dark:text-white dark:placeholder-zinc-500"
              />
            </div>

            {filteredConnections.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-8 text-center dark:border-[#242424] dark:bg-[#101010]">
                <p className="text-sm font-semibold text-slate-800 dark:text-white">
                  {connections.length === 0 ? 'No connections yet' : 'No matching connections'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                  {connections.length === 0
                    ? 'Explore freelancers and invite them to a project to build your network.'
                    : 'Try another name, username, or skill.'}
                </p>
                {connections.length === 0 && (
                  <Link
                    to="/app/explore?tab=freelancers"
                    className="tb-hero-gradient mt-4 inline-block rounded-full px-5 py-2 text-xs font-semibold text-white"
                  >
                    Explore Freelancers
                  </Link>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 overflow-hidden rounded-3xl border border-slate-200 bg-white dark:divide-[#1D1D1D] dark:border-[#242424] dark:bg-[#101010]">
                {filteredConnections.map((item) => (
                  <Link
                    key={`${item.project_id}:${item.freelancer_id}`}
                    to={`/app/freelancers/${encodeURIComponent(item.username)}`}
                    className="flex items-center gap-3.5 px-4 py-3.5 transition hover:bg-slate-50 dark:hover:bg-[#151515]"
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
                        @{item.username} • {item.primary_skill}
                      </p>

                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
                        <span className="truncate">
                          {item.last_message_preview
                            ? `"${item.last_message_preview}"`
                            : `Project: ${item.project_title}`}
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
                              navigate(
                                `/client/workspace/${encodeURIComponent(item.username)}?projectId=${encodeURIComponent(item.project_id)}`,
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-full border border-[#B85CFF]/50 bg-[#B85CFF]/15 px-3 py-1 text-[10px] font-semibold text-[#B85CFF] transition hover:bg-[#B85CFF]/25"
                          >
                            <MessageSquare className="h-3 w-3" /> Message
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
