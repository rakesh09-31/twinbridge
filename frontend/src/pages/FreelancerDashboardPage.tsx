import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, MessageSquare, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { SocialFeedSection } from '../components/SocialFeedSection';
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
  fetchConversations,
  fetchFreelancerDashboard,
  fetchFreelancerPortfolio,
  fetchFreelancerSkills,
  fetchNetworkStories,
  fetchProfileFollowing,
  fetchStoryHighlights,
  markStoryViewed,
  respondToInvitation,
} from '../services/api';
import type { ConversationSummary } from '../types/chat';
import type {
  NetworkStoryItem,
  StoryHighlightCollection,
} from '../types/clientWorkspace';
import type { FollowUserItem } from '../types/social';
import type {
  FreelancerDashboardResponse,
  FreelancerSkill,
  PortfolioItem,
} from '../types/portal';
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

function getOtherParticipant(conv: ConversationSummary, currentUserId: string) {
  return (
    conv.participants.find((p) => p.user_id && p.user_id !== currentUserId) ||
    conv.participants[0] ||
    null
  );
}

export function FreelancerDashboardPage() {
  const { user, profile, session } = useAuth();
  const [dashboard, setDashboard] = useState<FreelancerDashboardResponse | null>(null);
  const [portfolio, setPortfolio] = useState<PortfolioItem[]>([]);
  const [skills, setSkills] = useState<FreelancerSkill[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [stories, setStories] = useState<NetworkStoryItem[]>([]);
  const [following, setFollowing] = useState<FollowUserItem[]>([]);
  const [highlights, setHighlights] = useState<StoryHighlightCollection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [respondingId, setRespondingId] = useState<string | null>(null);

  const accessToken = session?.access_token || '';

  const loadDashboard = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const [data, port, sk, convRes, storyRes, hlRes, folRes] = await Promise.all([
        fetchFreelancerDashboard(accessToken),
        fetchFreelancerPortfolio(accessToken).catch(() => []),
        fetchFreelancerSkills(accessToken).catch(() => []),
        fetchConversations(accessToken).catch(() => []),
        fetchNetworkStories(accessToken).catch(() => ({ stories: [] })),
        fetchStoryHighlights(accessToken).catch(() => ({ highlights: [] })),
        user?.id
          ? fetchProfileFollowing(accessToken, user.id).catch(() => ({ users: [] }))
          : Promise.resolve({ users: [] }),
      ]);
      setDashboard(data);
      setPortfolio(port);
      setSkills(sk);
      setConversations(sortConversationsByLatest(Array.isArray(convRes) ? convRes : []));
      setStories(storyRes.stories || []);
      setHighlights(hlRes.highlights || []);
      setFollowing(folRes.users || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load freelancer feed.');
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

  // Deduplicated network members: ALL following + ALL connected conversation participants
  const storyNetworkMembers = useMemo<StoryNetworkMember[]>(() => {
    const map = new Map<string, StoryNetworkMember>();
    for (const f of following) {
      if (!f.id || f.id === user?.id) continue;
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
    return Array.from(map.values());
  }, [conversations, following, user?.id]);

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
    <PortalLayout portalRole="freelancer">
      {/* 1. Freelancer Welcome Banner */}
      <section className="tb-hero-gradient tb-neon-glow rounded-3xl p-5 text-white shadow-lg sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="inline-block rounded-full bg-white/20 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider">
              {primarySkill}
            </span>
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Welcome back, {freelancerName}</h1>
            <p className="text-xs text-white/90 sm:text-sm">
              {dashboard
                ? `${dashboard.active_projects_count} active projects • ${dashboard.pending_invitations_count} invitations`
                : 'Connect with clients, manage projects, and collaborate with Freelancer AI.'}
            </p>
          </div>

          <Link
            to="/freelancer/ai-assistant"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#050505] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#151515]"
          >
            <Plus className="h-4 w-4 text-[#00C8F5]" />
            Freelancer AI
          </Link>
        </div>
      </section>

      {/* 2. Your Network / Stories (single section only) */}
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

      {error && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs font-medium text-rose-200">
          {error}
        </div>
      )}

      {/* Pending Invitations (if any) */}
      {(dashboard?.pending_invitations.length ?? 0) > 0 && (
        <section className="space-y-2.5">
          <h2 className="px-1 text-sm font-bold text-slate-900 dark:text-white">Pending Invitations</h2>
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

      {loading ? (
        <div className="flex items-center justify-center py-12 text-xs text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading your workspace...
        </div>
      ) : (
        <>
          {/* 3. Recent Chats — All Connection Conversations */}
          <section aria-label="Recent Chats" className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Recent Chats ({conversations.length})
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-[#A5A5A5]">
                  Conversations with your connected clients and collaborators.
                </p>
              </div>
              <Link
                to="/freelancer/messages"
                className="text-xs font-semibold text-[#B85CFF] hover:underline"
              >
                All Chats →
              </Link>
            </div>

            {conversations.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center dark:border-[#242424] dark:bg-[#101010]">
                <MessageSquare className="mx-auto h-6 w-6 text-[#B85CFF]" />
                <p className="mt-2 text-xs font-semibold text-slate-800 dark:text-white">No conversations yet</p>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
                  Discover clients in Explore or open a project to start messaging.
                </p>
                <Link
                  to="/app/explore"
                  className="tb-hero-gradient mt-3 inline-block rounded-full px-4 py-1.5 text-[11px] font-semibold text-white"
                >
                  Explore Clients
                </Link>
              </div>
            ) : (
              <div className="space-y-2">
                {conversations.map((conv) => {
                  const other = getOtherParticipant(conv, user?.id || '');
                  const displayName =
                    other?.full_name || other?.username || conv.project?.project_title || conv.title || 'Conversation';
                  const handle = other?.username ? `@${other.username}` : '';
                  const preview = conv.last_message?.content || 'No messages yet. Say hello!';
                  const ts = conv.last_message?.created_at || conv.updated_at;
                  return (
                    <Link
                      key={conv.id}
                      to={`/freelancer/messages/${encodeURIComponent(conv.id)}`}
                      className="flex items-center gap-3.5 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs transition duration-200 hover:border-[#B85CFF]/55 hover:bg-purple-500/[0.03] hover:shadow-sm dark:border-[#242424] dark:bg-[#101010] dark:hover:bg-[#B85CFF]/[0.06]"
                    >
                      {other?.avatar_url ? (
                        <img
                          src={other.avatar_url}
                          alt={displayName}
                          className="h-11 w-11 shrink-0 rounded-full object-cover ring-1 ring-slate-200 dark:ring-[#2A2A2A]"
                        />
                      ) : (
                        <div className="tb-hero-gradient flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white">
                          {getInitials(displayName)}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                            {displayName}
                          </p>
                          {ts && (
                            <span className="shrink-0 text-[11px] font-medium text-slate-400 dark:text-zinc-500">
                              {formatConversationTimestamp(ts)}
                            </span>
                          )}
                        </div>
                        {(handle || conv.project?.project_title) && (
                          <p className="truncate text-[11px] text-[#00C8F5]">
                            {[handle, conv.project?.project_title].filter(Boolean).join(' • ')}
                          </p>
                        )}
                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <p className="truncate text-xs text-slate-500 dark:text-zinc-400">{preview}</p>
                          {conv.unread_count > 0 && (
                            <span className="flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded-full bg-[#EC45F5] px-1 text-[10px] font-bold text-white">
                              {conv.unread_count}
                            </span>
                          )}
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>

          {/* 4. Social Feed (WITHOUT duplicate Your Network section) */}
          <SocialFeedSection
            portalRole="freelancer"
            currentName={freelancerName}
            currentUsername={username}
            projects={dashboard?.assigned_projects ?? []}
            portfolioItems={portfolio}
            skills={skills}
            showNetwork={false}
          />
        </>
      )}
    </PortalLayout>
  );
}
