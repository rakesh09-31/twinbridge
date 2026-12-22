import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Briefcase,
  CheckCircle2,
  ExternalLink,
  Film,
  Heart,
  Layers,
  Loader2,
  MapPin,
  MessageCircle,
  MessageSquare,
  Plus,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { formatRelativeTime } from '../components/workspace/MyNetworkStories';
import { useAuth } from '../contexts/AuthContext';
import {
  addPostComment,
  createProfileVideo,
  createSocialPost,
  createOrGetDirectConversation,
  createWorkExperience,
  deleteProfileVideo,
  deleteSocialPost,
  deleteWorkExperience,
  fetchProfileFollowers,
  fetchProfileFollowing,
  fetchProfilePosts,
  fetchProfileVideos,
  fetchProjects,
  fetchPublicFreelancerProfile,
  fetchSocialProfileStats,
  fetchWorkExperience,
  followMember,
  inviteFreelancerByUsername,
  togglePostLike,
  unfollowMember,
} from '../services/api';
import type { PortfolioItem, Project, PublicFreelancerDetailResponse } from '../types/portal';
import type {
  FollowUserItem,
  FreelancerVideoItem,
  SocialPostItem,
  SocialProfileStats,
  WorkExperienceItem,
} from '../types/social';

type ProfileTab = 'about' | 'portfolio' | 'work' | 'projects' | 'posts' | 'videos';

const PROFILE_TABS: Array<{ id: ProfileTab; label: string }> = [
  { id: 'about', label: 'ABOUT' },
  { id: 'portfolio', label: 'PORTFOLIO' },
  { id: 'work', label: 'WORK' },
  { id: 'projects', label: 'PROJECTS' },
  { id: 'posts', label: 'POSTS' },
  { id: 'videos', label: 'VIDEOS' },
];

function getInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'FR'
  );
}

export function PublicFreelancerProfilePage() {
  const { username = '' } = useParams<{ username: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, session, role } = useAuth();
  const accessToken = session?.access_token || '';
  const portalRole = role === 'freelancer' ? 'freelancer' : 'client';

  const [data, setData] = useState<PublicFreelancerDetailResponse | null>(null);
  const [stats, setStats] = useState<SocialProfileStats | null>(null);
  const [experience, setExperience] = useState<WorkExperienceItem[]>([]);
  const [posts, setPosts] = useState<SocialPostItem[]>([]);
  const [videos, setVideos] = useState<FreelancerVideoItem[]>([]);
  const [activeTab, setActiveTab] = useState<ProfileTab>('about');
  const [projectCategory, setProjectCategory] = useState('All');

  const [clientProjects, setClientProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [showInviteBox, setShowInviteBox] = useState(searchParams.get('action') === 'invite');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Modals
  const [followModalType, setFollowModalType] = useState<'followers' | 'following' | null>(null);
  const [followList, setFollowList] = useState<FollowUserItem[]>([]);
  const [followListLoading, setFollowListLoading] = useState(false);
  const [selectedPortfolio, setSelectedPortfolio] = useState<PortfolioItem | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<FreelancerVideoItem | null>(null);

  // Owner composer states
  const [showExpForm, setShowExpForm] = useState(false);
  const [expCompany, setExpCompany] = useState('');
  const [expRole, setExpRole] = useState('');
  const [expStart, setExpStart] = useState('');
  const [expEnd, setExpEnd] = useState('');
  const [expDesc, setExpDesc] = useState('');

  const [postContent, setPostContent] = useState('');
  const [postTitle, setPostTitle] = useState('');
  const [postType, setPostType] = useState<'update' | 'project' | 'achievement' | 'showcase'>('update');
  const [postBusy, setPostBusy] = useState(false);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});

  const [showVideoForm, setShowVideoForm] = useState(false);
  const [vidTitle, setVidTitle] = useState('');
  const [vidUrl, setVidUrl] = useState('');
  const [vidCategory, setVidCategory] = useState('Project Demo');
  const [vidDesc, setVidDesc] = useState('');

  const loadProfile = useCallback(async () => {
    if (!accessToken || !username) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPublicFreelancerProfile(accessToken, username);
      setData(res);
      const targetId = res.profile.id;
      const [statsRes, expRes, postsRes, vidsRes] = await Promise.all([
        fetchSocialProfileStats(accessToken, targetId).catch(() => null),
        fetchWorkExperience(accessToken, targetId).catch(() => ({ experience: [] })),
        fetchProfilePosts(accessToken, targetId).catch(() => ({ posts: [] })),
        fetchProfileVideos(accessToken, targetId).catch(() => ({ videos: [] })),
      ]);
      if (statsRes) setStats(statsRes);
      setExperience(expRes.experience || []);
      setPosts(postsRes.posts || []);
      setVideos(vidsRes.videos || []);

      if (role === 'client') {
        const projs = await fetchProjects(accessToken).catch(() => []);
        setClientProjects(projs);
        if (projs.length > 0) setSelectedProjectId(projs[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load freelancer profile.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, role, username]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const profile = data?.profile;
  const isOwner = Boolean(user?.id && profile?.id && user.id === profile.id);

  const projectCategories = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const item of data?.portfolio ?? []) {
      if (item.category) set.add(item.category);
    }
    return Array.from(set);
  }, [data?.portfolio]);

  const filteredProjects = useMemo(() => {
    const items = data?.portfolio ?? [];
    if (projectCategory === 'All') return items;
    return items.filter((i) => i.category === projectCategory);
  }, [data?.portfolio, projectCategory]);

  const handleToggleFollow = async () => {
    if (!accessToken || !profile?.id || isOwner || followBusy) return;
    setFollowBusy(true);
    setError(null);
    try {
      if (stats?.is_following) {
        const res = await unfollowMember(accessToken, profile.id);
        setStats((prev) =>
          prev ? { ...prev, is_following: false, followers_count: res.followers_count } : prev,
        );
      } else {
        const res = await followMember(accessToken, profile.id);
        setStats((prev) =>
          prev ? { ...prev, is_following: true, followers_count: res.followers_count } : prev,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update follow status.');
    } finally {
      setFollowBusy(false);
    }
  };

  const openFollowModal = async (type: 'followers' | 'following') => {
    if (!accessToken || !profile?.id) return;
    setFollowModalType(type);
    setFollowListLoading(true);
    try {
      const res =
        type === 'followers'
          ? await fetchProfileFollowers(accessToken, profile.id)
          : await fetchProfileFollowing(accessToken, profile.id);
      setFollowList(res.users || []);
    } catch {
      setFollowList([]);
    } finally {
      setFollowListLoading(false);
    }
  };

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!accessToken || !selectedProjectId || !profile?.username) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await inviteFreelancerByUsername(accessToken, selectedProjectId, profile.username);
      setFeedback(
        `Collaboration invitation sent to @${profile.username}. Once accepted, you can message directly in Project Chat.`,
      );
      setShowInviteBox(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send invitation.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenChat = async () => {
    if (!profile?.id || !accessToken) return;
    if (role !== 'freelancer') {
      // Client -> Freelancer: compact human-only 1:1 direct chat (no connection/project/AI required)
      navigate(`/client/direct/${encodeURIComponent(profile.id)}`);
      return;
    }
    setError(null);
    try {
      const res = await createOrGetDirectConversation(accessToken, profile.id);
      navigate(`/freelancer/messages?direct=${encodeURIComponent(res.conversation.id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open direct chat.');
    }
  };

  const handleAddExperience = async (e: FormEvent) => {
    e.preventDefault();
    if (!accessToken || !expCompany.trim() || !expRole.trim()) return;
    try {
      const res = await createWorkExperience(accessToken, {
        company: expCompany.trim(),
        role_title: expRole.trim(),
        start_date: expStart.trim() || undefined,
        end_date: expEnd.trim() || undefined,
        responsibilities: expDesc.trim(),
      });
      setExperience((prev) => [res.item, ...prev]);
      setExpCompany('');
      setExpRole('');
      setExpStart('');
      setExpEnd('');
      setExpDesc('');
      setShowExpForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add experience.');
    }
  };

  const handleDeleteExperience = async (expId: string) => {
    if (!accessToken) return;
    try {
      await deleteWorkExperience(accessToken, expId);
      setExperience((prev) => prev.filter((item) => item.id !== expId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete experience.');
    }
  };

  const handleCreatePost = async (e: FormEvent) => {
    e.preventDefault();
    if (!accessToken || !postContent.trim() || postBusy) return;
    setPostBusy(true);
    try {
      const res = await createSocialPost(accessToken, {
        post_type: postType,
        title: postTitle.trim(),
        content: postContent.trim(),
      });
      setPosts((prev) => [res.post, ...prev]);
      setStats((prev) => (prev ? { ...prev, posts_count: prev.posts_count + 1 } : prev));
      setPostTitle('');
      setPostContent('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to publish post.');
    } finally {
      setPostBusy(false);
    }
  };

  const handleLikePost = async (postId: string) => {
    if (!accessToken) return;
    try {
      const res = await togglePostLike(accessToken, postId);
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId ? { ...p, liked_by_me: res.liked, likes_count: res.likes_count } : p,
        ),
      );
    } catch {
      // keep UI stable if migration pending
    }
  };

  const handleAddComment = async (postId: string) => {
    const draft = (commentDrafts[postId] || '').trim();
    if (!accessToken || !draft) return;
    try {
      const res = await addPostComment(accessToken, postId, draft);
      setPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, comments: [...p.comments, res.comment] } : p)),
      );
      setCommentDrafts((prev) => ({ ...prev, [postId]: '' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add comment.');
    }
  };

  const handleDeletePost = async (postId: string) => {
    if (!accessToken) return;
    try {
      await deleteSocialPost(accessToken, postId);
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      setStats((prev) => (prev ? { ...prev, posts_count: Math.max(0, prev.posts_count - 1) } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete post.');
    }
  };

  const handleAddVideo = async (e: FormEvent) => {
    e.preventDefault();
    if (!accessToken || !vidTitle.trim() || !vidUrl.trim()) return;
    try {
      const res = await createProfileVideo(accessToken, {
        title: vidTitle.trim(),
        video_url: vidUrl.trim(),
        category: vidCategory.trim() || 'Project Demo',
        description: vidDesc.trim(),
      });
      setVideos((prev) => [res.video, ...prev]);
      setVidTitle('');
      setVidUrl('');
      setVidDesc('');
      setShowVideoForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add video.');
    }
  };

  const handleDeleteVideo = async (videoId: string) => {
    if (!accessToken) return;
    try {
      await deleteProfileVideo(accessToken, videoId);
      setVideos((prev) => prev.filter((v) => v.id !== videoId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete video.');
    }
  };

  const initials = getInitials(profile?.full_name || profile?.username || 'F');

  return (
    <PortalLayout
      portalRole={portalRole}
      action={
        <Link
          to="/app/explore?tab=freelancers"
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Explore
        </Link>
      }
    >
      {loading ? (
        <div className="flex items-center justify-center py-14 text-xs text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading profile...
        </div>
      ) : error && !profile ? (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-950/30 p-6 text-center text-xs text-rose-200">
          {error}
        </div>
      ) : profile ? (
        <div className="space-y-5">
          {/* Creator Profile Header */}
          <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white dark:border-[#242424] dark:bg-[#101010]">
            <div className="tb-hero-gradient h-24 sm:h-28" />
            <div className="px-5 pb-6 sm:px-6">
              <div className="-mt-11 flex flex-wrap items-end justify-between gap-4">
                <div className="flex items-end gap-4">
                  <div className="tb-story-ring rounded-full p-[3px]">
                    {profile.avatar_url ? (
                      <img
                        src={profile.avatar_url}
                        alt={profile.full_name || profile.username}
                        className="h-20 w-20 rounded-full border-4 border-white object-cover sm:h-24 sm:w-24 dark:border-[#101010]"
                      />
                    ) : (
                      <div className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white bg-slate-100 text-xl font-bold text-slate-900 sm:h-24 sm:w-24 dark:border-[#101010] dark:bg-[#151515] dark:text-white">
                        {initials}
                      </div>
                    )}
                  </div>
                  <div className="pb-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-lg font-bold text-slate-900 sm:text-xl dark:text-white">
                        {profile.full_name || `@${profile.username}`}
                      </h1>
                      <span className="rounded-full bg-[#00C8F5]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase text-[#00C8F5]">
                        Freelancer
                      </span>
                    </div>
                    <p className="font-mono text-xs text-slate-500 dark:text-[#A5A5A5]">
                      @{profile.username}
                    </p>
                  </div>
                </div>

                {/* Real Database-Backed Stats */}
                <div className="flex flex-wrap gap-5 text-center">
                  <div>
                    <p className="text-base font-bold text-slate-900 dark:text-white">
                      {data?.portfolio.length ?? 0}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-[#A5A5A5]">Projects</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void openFollowModal('followers')}
                    className="transition hover:opacity-80"
                  >
                    <p className="text-base font-bold text-slate-900 dark:text-white">
                      {stats?.followers_count ?? 0}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-[#A5A5A5]">Followers</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => void openFollowModal('following')}
                    className="transition hover:opacity-80"
                  >
                    <p className="text-base font-bold text-slate-900 dark:text-white">
                      {stats?.following_count ?? 0}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-[#A5A5A5]">Following</p>
                  </button>
                  <div>
                    <p className="text-base font-bold text-[#B85CFF]">
                      {stats?.posts_count ?? posts.length}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-[#A5A5A5]">Posts</p>
                  </div>
                </div>
              </div>

              <div className="mt-4 space-y-2 text-xs text-slate-600 dark:text-[#A5A5A5]">
                {profile.primary_skill && (
                  <p className="inline-flex items-center gap-1.5 font-semibold text-[#B85CFF]">
                    <Sparkles className="h-3.5 w-3.5" /> {profile.primary_skill}
                  </p>
                )}
                {profile.bio && (
                  <p className="leading-relaxed text-slate-700 dark:text-slate-200">{profile.bio}</p>
                )}
                {profile.location && (
                  <p className="inline-flex items-center gap-1 text-xs text-[#00C8F5]">
                    <MapPin className="h-3.5 w-3.5" /> {profile.location}
                  </p>
                )}
              </div>

              {/* Action Buttons */}
              <div className="mt-4 flex flex-wrap gap-2">
                {!isOwner && (
                  <button
                    type="button"
                    disabled={followBusy}
                    onClick={() => void handleToggleFollow()}
                    className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition disabled:opacity-50 ${
                      stats?.is_following
                        ? 'border border-[#B85CFF]/50 bg-[#B85CFF]/15 text-[#B85CFF]'
                        : 'tb-hero-gradient text-white'
                    }`}
                  >
                    {stats?.is_following ? (
                      <>
                        <UserCheck className="h-3.5 w-3.5" /> Following
                      </>
                    ) : (
                      <>
                        <UserPlus className="h-3.5 w-3.5" /> Follow
                      </>
                    )}
                  </button>
                )}

                {role === 'client' && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleOpenChat}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-900 hover:border-[#00C8F5] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                    >
                      <MessageSquare className="h-3.5 w-3.5 text-[#00C8F5]" />
                      Message
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowInviteBox((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#B85CFF]/50 bg-[#B85CFF]/15 px-4 py-2 text-xs font-semibold text-[#B85CFF] hover:bg-[#B85CFF]/25"
                    >
                      <Briefcase className="h-3.5 w-3.5" />
                      Hire / Invite
                    </button>
                  </>
                )}

                {isOwner && (
                  <Link
                    to="/freelancer/profile"
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-900 hover:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                  >
                    Edit Profile
                  </Link>
                )}
              </div>
            </div>

            {/* Profile Section Tabs */}
            <nav
              aria-label="Profile sections"
              className="story-scroll-container flex border-t border-slate-200 px-3 dark:border-[#242424]"
            >
              {PROFILE_TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`relative shrink-0 px-4 py-3 text-[11px] font-bold tracking-wider transition ${
                      active
                        ? 'tb-gradient-text'
                        : 'text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                    {active && (
                      <span className="tb-hero-gradient absolute inset-x-3 bottom-0 h-0.5 rounded-full" />
                    )}
                  </button>
                );
              })}
            </nav>
          </section>

          {feedback && (
            <div className="flex items-center gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-950/30 px-4 py-3 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{feedback}</span>
            </div>
          )}

          {error && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
              {error}
            </div>
          )}

          {/* Invite to Project Box */}
          {role === 'client' && showInviteBox && (
            <form
              onSubmit={(e) => void handleInvite(e)}
              className="space-y-3 rounded-2xl border border-[#B85CFF]/50 bg-white p-4 dark:bg-[#101010]"
            >
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Invite @{profile.username} to collaborate
              </h2>
              {clientProjects.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-[#A5A5A5]">
                  Create a project first in{' '}
                  <Link to="/app/create" className="text-[#B85CFF] underline">
                    Create
                  </Link>{' '}
                  to send an invitation.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <select
                    value={selectedProjectId}
                    onChange={(e) => setSelectedProjectId(e.target.value)}
                    className="min-w-[200px] flex-1 rounded-full border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                  >
                    {clientProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.project_title}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-full bg-[#EC45F5] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                  >
                    {busy ? 'Sending...' : 'Send Invitation'}
                  </button>
                </div>
              )}
            </form>
          )}

          {/* TAB: ABOUT */}
          {activeTab === 'about' && (
            <div className="space-y-4">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-[#242424] dark:bg-[#101010]">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">About</h2>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {profile.bio || 'No professional summary added yet.'}
                </p>
                {profile.location && (
                  <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-[#00C8F5]">
                    <MapPin className="h-3.5 w-3.5" /> {profile.location}
                  </p>
                )}
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-[#242424] dark:bg-[#101010]">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Skills & Expertise
                </h2>
                <div className="mt-3 flex flex-wrap gap-2">
                  {(data?.structured_skills ?? []).map((sk) => (
                    <span
                      key={sk.id}
                      className="rounded-full border border-[#B85CFF]/40 bg-[#B85CFF]/15 px-3 py-1 text-xs font-semibold text-[#B85CFF]"
                    >
                      {sk.skill_name} • {sk.proficiency_level}
                    </span>
                  ))}
                  {profile.skills.map((sk) => (
                    <span
                      key={sk}
                      className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-600 dark:border-[#242424] dark:bg-[#151515] dark:text-[#A5A5A5]"
                    >
                      {sk}
                    </span>
                  ))}
                  {!data?.structured_skills.length && !profile.skills.length && (
                    <p className="text-xs text-slate-500 dark:text-[#A5A5A5]">
                      No public skills listed yet.
                    </p>
                  )}
                </div>
              </section>
            </div>
          )}

          {/* TAB: PORTFOLIO */}
          {activeTab === 'portfolio' && (
            <section id="portfolio-gallery" className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <Layers className="h-4 w-4 text-[#EC45F5]" />
                  Public Portfolio ({data?.portfolio.length ?? 0})
                </h2>
                {isOwner && (
                  <Link
                    to="/freelancer/portfolio"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#B85CFF] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" /> Manage Portfolio
                  </Link>
                )}
              </div>

              {!data?.portfolio.length ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-[#A5A5A5]">
                  No public portfolio entries yet.
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {data.portfolio.map((item) => (
                    <article
                      key={item.id}
                      onClick={() => setSelectedPortfolio(item)}
                      className="cursor-pointer rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-[#B85CFF]/60 dark:border-[#242424] dark:bg-[#101010]"
                    >
                      <span className="rounded-full bg-[#EC45F5]/15 px-2 py-0.5 text-[10px] font-semibold text-[#EC45F5]">
                        {item.category}
                      </span>
                      <h3 className="mt-2 text-sm font-bold text-slate-900 dark:text-white">
                        {item.title}
                      </h3>
                      <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-slate-600 dark:text-[#A5A5A5]">
                        {item.description}
                      </p>
                      {item.skills_used.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1">
                          {item.skills_used.map((s) => (
                            <span
                              key={s}
                              className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-[#151515] dark:text-[#A5A5A5]"
                            >
                              {s}
                            </span>
                          ))}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* TAB: WORK */}
          {activeTab === 'work' && (
            <section className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Work Experience ({experience.length})
                </h2>
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => setShowExpForm((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#B85CFF] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Experience
                  </button>
                )}
              </div>

              {isOwner && showExpForm && (
                <form
                  onSubmit={(e) => void handleAddExperience(e)}
                  className="space-y-2.5 rounded-2xl border border-[#B85CFF]/40 bg-white p-4 dark:bg-[#101010]"
                >
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      value={expRole}
                      onChange={(e) => setExpRole(e.target.value)}
                      placeholder="Role / Title *"
                      required
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                    />
                    <input
                      value={expCompany}
                      onChange={(e) => setExpCompany(e.target.value)}
                      placeholder="Company / Client *"
                      required
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                    />
                    <input
                      value={expStart}
                      onChange={(e) => setExpStart(e.target.value)}
                      placeholder="Start date (e.g. Jan 2024)"
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                    />
                    <input
                      value={expEnd}
                      onChange={(e) => setExpEnd(e.target.value)}
                      placeholder="End date (or Present)"
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={expDesc}
                    onChange={(e) => setExpDesc(e.target.value)}
                    placeholder="Key responsibilities and outcomes"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowExpForm(false)}
                      className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs dark:border-[#242424]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="tb-hero-gradient rounded-xl px-4 py-1.5 text-xs font-semibold text-white"
                    >
                      Save
                    </button>
                  </div>
                </form>
              )}

              {experience.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-[#A5A5A5]">
                  No formal work experience added yet. Check Portfolio & Projects for independent work.
                </div>
              ) : (
                <div className="space-y-3">
                  {experience.map((item) => (
                    <article
                      key={item.id}
                      className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-[#242424] dark:bg-[#101010]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                            {item.role_title}
                          </h3>
                          <p className="text-xs font-medium text-[#00C8F5]">
                            {item.company} • {item.employment_type}
                          </p>
                          {(item.start_date || item.end_date) && (
                            <p className="mt-0.5 text-[11px] text-slate-400">
                              {item.start_date || 'Start'} — {item.is_current ? 'Present' : item.end_date || 'Present'}
                            </p>
                          )}
                        </div>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteExperience(item.id)}
                            aria-label="Delete experience"
                            className="rounded-full p-1.5 text-rose-400 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      {item.responsibilities && (
                        <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                          {item.responsibilities}
                        </p>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* TAB: PROJECTS */}
          {activeTab === 'projects' && (
            <section className="space-y-3">
              <div className="story-scroll-container flex gap-2 pb-1">
                {projectCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setProjectCategory(cat)}
                    className={`shrink-0 rounded-full px-3.5 py-1.5 text-[11px] font-semibold transition ${
                      projectCategory === cat
                        ? 'tb-hero-gradient text-white'
                        : 'border border-slate-200 bg-white text-slate-600 dark:border-[#242424] dark:bg-[#101010] dark:text-zinc-300'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {filteredProjects.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-[#A5A5A5]">
                  No public projects in this category yet.
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {filteredProjects.map((item) => (
                    <article
                      key={item.id}
                      onClick={() => setSelectedPortfolio(item)}
                      className="cursor-pointer rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-[#00C8F5]/60 dark:border-[#242424] dark:bg-[#101010]"
                    >
                      <span className="rounded-full bg-[#00C8F5]/15 px-2 py-0.5 text-[10px] font-semibold text-[#00C8F5]">
                        {item.category}
                      </span>
                      <h3 className="mt-2 text-sm font-bold text-slate-900 dark:text-white">
                        {item.title}
                      </h3>
                      <p className="mt-1 line-clamp-2 text-xs text-slate-600 dark:text-[#A5A5A5]">
                        {item.description}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* TAB: POSTS */}
          {activeTab === 'posts' && (
            <section className="space-y-4">
              {isOwner && (
                <form
                  onSubmit={(e) => void handleCreatePost(e)}
                  className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 dark:border-[#242424] dark:bg-[#101010]"
                >
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={postType}
                      onChange={(e) => setPostType(e.target.value as typeof postType)}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                    >
                      <option value="update">Work Update</option>
                      <option value="project">Project Announcement</option>
                      <option value="achievement">Achievement</option>
                      <option value="showcase">Showcase</option>
                    </select>
                    <input
                      value={postTitle}
                      onChange={(e) => setPostTitle(e.target.value)}
                      placeholder="Optional headline"
                      className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                    />
                  </div>
                  <textarea
                    rows={3}
                    value={postContent}
                    onChange={(e) => setPostContent(e.target.value)}
                    placeholder="Share a project update, milestone, or insight…"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={postBusy || !postContent.trim()}
                      className="tb-hero-gradient rounded-xl px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {postBusy ? 'Publishing…' : 'Publish Post'}
                    </button>
                  </div>
                </form>
              )}

              {posts.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-[#A5A5A5]">
                  No posts published yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {posts.map((post) => (
                    <article
                      key={post.id}
                      className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-[#242424] dark:bg-[#101010]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="rounded-full bg-[#B85CFF]/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-[#B85CFF]">
                            {post.post_type}
                          </span>
                          {post.title && (
                            <h3 className="mt-1.5 text-sm font-bold text-slate-900 dark:text-white">
                              {post.title}
                            </h3>
                          )}
                          <p className="text-[11px] text-slate-400">
                            {formatRelativeTime(post.created_at)}
                          </p>
                        </div>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => void handleDeletePost(post.id)}
                            aria-label="Delete post"
                            className="rounded-full p-1.5 text-rose-400 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      <p className="whitespace-pre-line text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                        {post.content}
                      </p>

                      {post.media_url && post.media_type === 'image' && (
                        <img
                          src={post.media_url}
                          alt={post.title || 'Post media'}
                          className="max-h-72 w-full rounded-xl object-cover"
                        />
                      )}

                      <div className="flex items-center gap-4 border-t border-slate-100 pt-2.5 text-xs dark:border-[#1E1E1E]">
                        <button
                          type="button"
                          onClick={() => void handleLikePost(post.id)}
                          className={`inline-flex items-center gap-1.5 font-semibold transition ${
                            post.liked_by_me ? 'text-[#EC45F5]' : 'text-slate-500 dark:text-zinc-400'
                          }`}
                        >
                          <Heart
                            className={`h-3.5 w-3.5 ${post.liked_by_me ? 'fill-[#EC45F5]' : ''}`}
                          />
                          {post.likes_count}
                        </button>
                        <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-zinc-400">
                          <MessageCircle className="h-3.5 w-3.5" />
                          {post.comments.length}
                        </span>
                      </div>

                      {post.comments.length > 0 && (
                        <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 dark:bg-[#151515]">
                          {post.comments.map((cm) => (
                            <p key={cm.id} className="text-xs text-slate-700 dark:text-slate-200">
                              <span className="font-semibold text-[#00C8F5]">
                                @{cm.author_username || cm.author_name}
                              </span>{' '}
                              {cm.content}
                            </p>
                          ))}
                        </div>
                      )}

                      <div className="flex gap-2">
                        <input
                          value={commentDrafts[post.id] || ''}
                          onChange={(e) =>
                            setCommentDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))
                          }
                          placeholder="Write a comment…"
                          className="flex-1 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() => void handleAddComment(post.id)}
                          aria-label="Send comment"
                          className="rounded-full bg-[#B85CFF]/20 p-2 text-[#B85CFF] hover:bg-[#B85CFF]/30"
                        >
                          <Send className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* TAB: VIDEOS */}
          {activeTab === 'videos' && (
            <section className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <Film className="h-4 w-4 text-[#00C8F5]" />
                  Work Videos ({videos.length})
                </h2>
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => setShowVideoForm((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#B85CFF] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Video
                  </button>
                )}
              </div>

              {isOwner && showVideoForm && (
                <form
                  onSubmit={(e) => void handleAddVideo(e)}
                  className="space-y-2.5 rounded-2xl border border-[#B85CFF]/40 bg-white p-4 dark:bg-[#101010]"
                >
                  <input
                    value={vidTitle}
                    onChange={(e) => setVidTitle(e.target.value)}
                    placeholder="Video title *"
                    required
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                  />
                  <input
                    value={vidUrl}
                    onChange={(e) => setVidUrl(e.target.value)}
                    placeholder="HTTPS video URL (MP4/WebM) *"
                    required
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                  />
                  <input
                    value={vidCategory}
                    onChange={(e) => setVidCategory(e.target.value)}
                    placeholder="Category (e.g. Project Demo)"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                  />
                  <textarea
                    rows={2}
                    value={vidDesc}
                    onChange={(e) => setVidDesc(e.target.value)}
                    placeholder="Description"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowVideoForm(false)}
                      className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs dark:border-[#242424]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="tb-hero-gradient rounded-xl px-4 py-1.5 text-xs font-semibold text-white"
                    >
                      Save Video
                    </button>
                  </div>
                </form>
              )}

              {videos.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-[#A5A5A5]">
                  No work showcase videos added yet.
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {videos.map((v) => (
                    <article
                      key={v.id}
                      className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-[#242424] dark:bg-[#101010]"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedVideo(v)}
                        className="flex h-36 w-full items-center justify-center bg-gradient-to-tr from-[#181226] via-[#1c1028] to-[#0a2333] text-white transition hover:opacity-90"
                      >
                        {v.thumbnail_url ? (
                          <img
                            src={v.thumbnail_url}
                            alt={v.title}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Film className="h-10 w-10 text-[#00C8F5]" />
                        )}
                      </button>
                      <div className="flex items-start justify-between gap-2 p-4">
                        <div className="min-w-0">
                          <span className="rounded-full bg-[#00C8F5]/15 px-2 py-0.5 text-[10px] font-semibold text-[#00C8F5]">
                            {v.category}
                          </span>
                          <h3 className="mt-1.5 truncate text-sm font-bold text-slate-900 dark:text-white">
                            {v.title}
                          </h3>
                          {v.description && (
                            <p className="mt-1 line-clamp-2 text-xs text-slate-500 dark:text-[#A5A5A5]">
                              {v.description}
                            </p>
                          )}
                        </div>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteVideo(v.id)}
                            aria-label="Delete video"
                            className="rounded-full p-1.5 text-rose-400 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      ) : null}

      {/* Followers / Following Modal */}
      {followModalType && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm space-y-3 rounded-3xl border border-[#242424] bg-[#101010] p-5 text-white shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold capitalize">{followModalType}</h3>
              <button
                type="button"
                onClick={() => setFollowModalType(null)}
                aria-label="Close"
                className="rounded-full p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {followListLoading ? (
              <div className="py-6 text-center text-xs text-zinc-400">Loading…</div>
            ) : followList.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-400">No users yet.</p>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto">
                {followList.map((u) => (
                  <Link
                    key={u.id}
                    to={`/app/freelancers/${encodeURIComponent(u.username)}`}
                    onClick={() => setFollowModalType(null)}
                    className="flex items-center gap-3 rounded-xl border border-[#242424] bg-[#151515] p-2.5 hover:border-[#B85CFF]"
                  >
                    {u.avatar_url ? (
                      <img
                        src={u.avatar_url}
                        alt={u.full_name}
                        className="h-9 w-9 rounded-full object-cover"
                      />
                    ) : (
                      <div className="tb-hero-gradient flex h-9 w-9 items-center justify-center rounded-full text-[11px] font-bold">
                        {getInitials(u.full_name)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold">{u.full_name}</p>
                      <p className="truncate text-[11px] text-[#00C8F5]">
                        @{u.username} {u.primary_skill ? `• ${u.primary_skill}` : ''}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Portfolio Detail Modal */}
      {selectedPortfolio && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg space-y-4 rounded-3xl border border-[#242424] bg-[#101010] p-6 text-white shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="rounded-full bg-[#EC45F5]/15 px-2.5 py-0.5 text-[10px] font-semibold text-[#EC45F5]">
                  {selectedPortfolio.category}
                </span>
                <h3 className="mt-2 text-base font-bold">{selectedPortfolio.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPortfolio(null)}
                aria-label="Close"
                className="rounded-full p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-zinc-200">{selectedPortfolio.description}</p>
            {selectedPortfolio.skills_used.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {selectedPortfolio.skills_used.map((s) => (
                  <span
                    key={s}
                    className="rounded-full bg-[#151515] px-2.5 py-1 text-[11px] text-zinc-300"
                  >
                    {s}
                  </span>
                ))}
              </div>
            )}
            {selectedPortfolio.project_url && (
              <a
                href={selectedPortfolio.project_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00C8F5] hover:underline"
              >
                Open Live Project <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </div>
      )}

      {/* Video Player Modal */}
      {selectedVideo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl space-y-3 rounded-3xl border border-[#242424] bg-[#101010] p-5 text-white shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold">{selectedVideo.title}</h3>
                <p className="text-xs text-[#00C8F5]">{selectedVideo.category}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedVideo(null)}
                aria-label="Close"
                className="rounded-full p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <video
              src={selectedVideo.video_url}
              controls
              autoPlay
              className="max-h-[60vh] w-full rounded-2xl bg-black"
            />
            {selectedVideo.description && (
              <p className="text-xs leading-relaxed text-zinc-300">{selectedVideo.description}</p>
            )}
          </div>
        </div>
      )}
    </PortalLayout>
  );
}
