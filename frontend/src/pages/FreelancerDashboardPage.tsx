import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Loader2, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { SocialFeedSection } from '../components/SocialFeedSection';
import { MyNetworkStories, type StoryNetworkMember } from '../components/workspace/MyNetworkStories';
import { useAuth } from '../contexts/AuthContext';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  addStoryToHighlight,
  createNetworkStory,
  createStoryHighlight,
  deleteNetworkStory,
  exploreFreelancerProjects,
  fetchFreelancerDashboard,
  fetchFreelancerPortfolio,
  fetchFreelancerSkills,
  fetchNetworkStories,
  fetchProfileFollowing,
  fetchStoryHighlights,
  markStoryViewed,
  respondToInvitation,
} from '../services/api';
import type {
  NetworkStoryItem,
  StoryHighlightCollection,
} from '../types/clientWorkspace';
import type { FollowUserItem } from '../types/social';
import type {
  ExploreProjectItem,
  FreelancerDashboardResponse,
  FreelancerSkill,
  PortfolioItem,
} from '../types/portal';
import { formatBudgetRange } from '../utils/format';

export function FreelancerDashboardPage() {
  const { user, profile, session } = useAuth();
  const [dashboard, setDashboard] = useState<FreelancerDashboardResponse | null>(null);
  const [recommended, setRecommended] = useState<ExploreProjectItem[]>([]);
  const [portfolio, setPortfolio] = useState<PortfolioItem[]>([]);
  const [skills, setSkills] = useState<FreelancerSkill[]>([]);
  const [stories, setStories] = useState<NetworkStoryItem[]>([]);
  const [following, setFollowing] = useState<FollowUserItem[]>([]);
  const [highlights, setHighlights] = useState<StoryHighlightCollection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [respondingId, setRespondingId] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    setError(null);
    try {
      const [data, port, sk, explore, storyRes, hlRes, folRes] = await Promise.all([
        fetchFreelancerDashboard(session.access_token),
        fetchFreelancerPortfolio(session.access_token).catch(() => []),
        fetchFreelancerSkills(session.access_token).catch(() => []),
        exploreFreelancerProjects(session.access_token, {}).catch(() => []),
        fetchNetworkStories(session.access_token).catch(() => ({ stories: [] })),
        fetchStoryHighlights(session.access_token).catch(() => ({ highlights: [] })),
        user?.id
          ? fetchProfileFollowing(session.access_token, user.id).catch(() => ({ users: [] }))
          : Promise.resolve({ users: [] }),
      ]);
      setDashboard(data);
      setPortfolio(port);
      setSkills(sk);
      setRecommended(explore.slice(0, 4));
      setStories(storyRes.stories || []);
      setHighlights(hlRes.highlights || []);
      setFollowing(folRes.users || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load freelancer feed.');
    } finally {
      setLoading(false);
    }
  }, [session?.access_token]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleInvitationAction = async (projectId: string, action: 'accepted' | 'declined') => {
    if (!session?.access_token) return;
    setRespondingId(projectId);
    setError(null);
    try {
      await respondToInvitation(session.access_token, projectId, action);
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

  const accessToken = session?.access_token || '';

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

  const storyNetworkMembers: StoryNetworkMember[] = following.map((f) => ({
    id: f.id,
    username: f.username,
    fullName: f.full_name,
    avatarUrl: f.avatar_url,
    primarySkill: f.primary_skill,
  }));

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
      {/* A. Welcome Banner */}
      <section className="tb-hero-gradient tb-neon-glow rounded-3xl p-5 text-white shadow-lg sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="inline-block rounded-full bg-white/20 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider">
              {primarySkill}
            </span>
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Welcome back, {freelancerName}</h1>
            <p className="text-xs text-white/90 sm:text-sm">
              {dashboard
                ? `${dashboard.active_projects_count} active jobs • ${dashboard.pending_invitations_count} invitations`
                : 'Discover briefs, showcase work, and plan with your AI Assistant.'}
            </p>
          </div>

          <Link
            to="/app/create"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#050505] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#151515]"
          >
            <Plus className="h-4 w-4 text-[#00C8F5]" />
            Create
          </Link>
        </div>
      </section>

      {/* B. MY NETWORK — Instagram-Style Horizontal Stories Row */}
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
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading your feed...
        </div>
      ) : (
        <>
          {/* C. Recommended Projects / Briefs */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Recommended Briefs</h2>
              <Link to="/app/explore" className="inline-flex items-center gap-1 text-xs font-semibold text-[#B85CFF] hover:underline">
                Explore all <ArrowRight className="h-3 w-3" />
              </Link>
            </div>

            {recommended.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-5 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-[#A5A5A5]">
                No public briefs available right now. Check Explore later.
              </div>
            ) : (
              <div className="flex gap-3 overflow-x-auto pb-1">
                {recommended.map((proj) => (
                  <div
                    key={proj.id}
                    className="w-64 shrink-0 rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-[#B85CFF]/50 dark:border-[#242424] dark:bg-[#101010]"
                  >
                    <span className="rounded-full bg-[#00C8F5]/15 px-2 py-0.5 text-[10px] font-semibold text-[#00C8F5]">
                      {proj.category}
                    </span>
                    <h3 className="mt-2 truncate text-sm font-bold text-slate-900 dark:text-white">{proj.project_title}</h3>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-500 dark:text-[#A5A5A5]">{proj.description}</p>
                    <div className="mt-3 flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[#B85CFF]">
                        {formatBudgetRange(proj.budget_min, proj.budget_max, proj.currency)}
                      </span>
                      <Link to="/freelancer/work" className="font-semibold text-white hover:underline">
                        View →
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* B. Your Network + D. Social Feed */}
          <SocialFeedSection
            portalRole="freelancer"
            currentName={freelancerName}
            currentUsername={username}
            projects={dashboard?.assigned_projects ?? []}
            portfolioItems={portfolio}
            skills={skills}
            showNetwork
          />
        </>
      )}
    </PortalLayout>
  );
}
