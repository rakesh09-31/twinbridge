import { useState } from 'react';
import {
  Bookmark,
  Bot,
  Check,
  Heart,
  MessageCircle,
  Plus,
  Share2,
  UserPlus,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { UserRole } from '../types/auth';
import type { ExploreProjectItem, FreelancerSkill, PortfolioItem, Project } from '../types/portal';
import { formatBudgetRange, formatDateShort } from '../utils/format';

export type FeedFilter = 'for_you' | 'following' | 'projects' | 'portfolios' | 'collaboration' | 'skills';

const FILTER_TABS: Array<{ key: FeedFilter; label: string }> = [
  { key: 'for_you', label: 'For You' },
  { key: 'following', label: 'Following' },
  { key: 'projects', label: 'Projects' },
  { key: 'portfolios', label: 'Portfolios' },
  { key: 'collaboration', label: 'Collaboration' },
  { key: 'skills', label: 'Skills' },
];

interface FeedPostItem {
  id: string;
  kind: 'project' | 'portfolio' | 'collaboration' | 'skill';
  authorName: string;
  authorHandle: string;
  authorRole: 'CLIENT' | 'FREELANCER';
  timestamp: string;
  title: string;
  content: string;
  tags: string[];
  metaLine?: string;
  detailLink: string;
  chatLink: string;
  dualAgentLink?: string;
}

interface SocialFeedSectionProps {
  portalRole: UserRole;
  currentName: string;
  currentUsername: string;
  projects: Array<Project | ExploreProjectItem>;
  portfolioItems?: PortfolioItem[];
  skills?: FreelancerSkill[];
  showNetwork?: boolean;
}

export function SocialFeedSection({
  portalRole,
  currentName,
  currentUsername,
  projects,
  portfolioItems = [],
  skills = [],
  showNetwork = true,
}: SocialFeedSectionProps) {
  const [filter, setFilter] = useState<FeedFilter>('for_you');
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  const [followingHandles, setFollowingHandles] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const feedPosts: FeedPostItem[] = [];

  for (const p of projects) {
    const isClientOwned = portalRole === 'client';
    feedPosts.push({
      id: `proj-${p.id}`,
      kind: p.status === 'active' || p.status === 'in_review' ? 'collaboration' : 'project',
      authorName: isClientOwned ? currentName : 'Project Client',
      authorHandle: isClientOwned ? currentUsername : 'client_owner',
      authorRole: 'CLIENT',
      timestamp: formatDateShort(p.created_at),
      title: p.project_title,
      content: p.description,
      tags: [p.category, p.status.replace(/_/g, ' ')].filter(Boolean),
      metaLine: `${formatBudgetRange(p.budget_min, p.budget_max, p.currency)}${
        p.deadline ? ` • Due ${formatDateShort(p.deadline)}` : ''
      }`,
      detailLink: isClientOwned ? `/client/projects/${p.id}` : '/freelancer/work',
      chatLink: isClientOwned ? '/client/messages' : '/freelancer/messages',
      dualAgentLink: `/shared/dual-agent/${p.id}`,
    });
  }

  for (const item of portfolioItems) {
    feedPosts.push({
      id: `port-${item.id}`,
      kind: 'portfolio',
      authorName: currentName,
      authorHandle: currentUsername,
      authorRole: 'FREELANCER',
      timestamp: formatDateShort(item.created_at),
      title: item.title,
      content: item.description,
      tags: item.skills_used?.length ? item.skills_used : ['Portfolio'],
      metaLine: item.project_url || undefined,
      detailLink: '/freelancer/portfolio',
      chatLink: '/freelancer/messages',
    });
  }

  if (skills.length > 0) {
    feedPosts.push({
      id: 'skills-summary',
      kind: 'skill',
      authorName: currentName,
      authorHandle: currentUsername,
      authorRole: 'FREELANCER',
      timestamp: 'Skills',
      title: 'Technical Stack & Capabilities',
      content: `Verified skills ready for collaboration: ${skills.map((s) => s.skill_name).join(', ')}.`,
      tags: skills.slice(0, 5).map((s) => s.skill_name),
      detailLink: '/freelancer/profile',
      chatLink: '/freelancer/messages',
    });
  }

  const visiblePosts = feedPosts.filter((post) => {
    if (filter === 'for_you') return true;
    if (filter === 'following') return Boolean(followingHandles[post.authorHandle]);
    if (filter === 'projects') return post.kind === 'project';
    if (filter === 'portfolios') return post.kind === 'portfolio';
    if (filter === 'collaboration') return post.kind === 'collaboration';
    if (filter === 'skills') return post.kind === 'skill';
    return true;
  });

  const handleShare = async (id: string, link: string) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${link}`);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const userInitials =
    currentName
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'TB';

  return (
    <div className="space-y-5">
      {/* B. Your Network (Stories Row) */}
      {showNetwork && (
        <section aria-label="Your Network" className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Your Network</h2>
            <Link to="/app/explore" className="text-xs font-semibold text-[#B85CFF] hover:underline">
              Discover
            </Link>
          </div>

          <div className="flex items-center gap-4 overflow-x-auto rounded-2xl border border-slate-200 bg-white px-4 py-3.5 dark:border-[#242424] dark:bg-[#101010]">
            {/* Current User Story with + indicator */}
            <Link to="/app/create" className="flex shrink-0 flex-col items-center gap-1.5">
              <div className="relative">
                <div className="tb-story-ring flex h-14 w-14 items-center justify-center rounded-full p-[2px]">
                  <div className="flex h-full w-full items-center justify-center rounded-full bg-white text-xs font-bold text-slate-900 dark:bg-[#101010] dark:text-white">
                    {userInitials}
                  </div>
                </div>
                <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-[#B85CFF] text-white dark:border-[#101010]">
                  <Plus className="h-3 w-3" />
                </span>
              </div>
              <span className="max-w-[64px] truncate text-[11px] font-medium text-slate-700 dark:text-[#A5A5A5]">
                Your Story
              </span>
            </Link>

            {/* AI Assistant Story */}
            <Link
              to={portalRole === 'client' ? '/client/ai-twin' : '/freelancer/ai-assistant'}
              className="flex shrink-0 flex-col items-center gap-1.5"
            >
              <div className="tb-story-ring flex h-14 w-14 items-center justify-center rounded-full p-[2px]">
                <div className="flex h-full w-full items-center justify-center rounded-full bg-white dark:bg-[#101010]">
                  <Bot className="h-6 w-6 text-[#B85CFF]" />
                </div>
              </div>
              <span className="max-w-[64px] truncate text-[11px] font-medium text-slate-700 dark:text-[#A5A5A5]">
                {portalRole === 'client' ? 'AI Twin' : 'AI Partner'}
              </span>
            </Link>

            {/* Active Project / Collaborator Stories */}
            {projects.slice(0, 6).map((proj) => {
              const initials = (proj.project_title || 'P')
                .split(/\s+/)
                .slice(0, 2)
                .map((w) => w[0]?.toUpperCase() || '')
                .join('');
              return (
                <Link
                  key={`story-${proj.id}`}
                  to={`/shared/dual-agent/${proj.id}`}
                  className="flex shrink-0 flex-col items-center gap-1.5"
                >
                  <div className="tb-story-ring flex h-14 w-14 items-center justify-center rounded-full p-[2px]">
                    <div className="flex h-full w-full items-center justify-center rounded-full bg-white text-xs font-bold text-slate-900 dark:bg-[#151515] dark:text-white">
                      {initials}
                    </div>
                  </div>
                  <span className="max-w-[64px] truncate text-[11px] font-medium text-slate-600 dark:text-[#A5A5A5]">
                    {proj.project_title}
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* D. Social Feed Header + Filters */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Social Feed</h2>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {FILTER_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setFilter(t.key)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                filter === t.key
                  ? 'tb-hero-gradient text-white shadow-sm'
                  : 'border border-slate-200 bg-white text-slate-600 hover:border-[#B85CFF]/50 dark:border-[#242424] dark:bg-[#101010] dark:text-[#A5A5A5] dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Feed Cards */}
        {visiblePosts.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center dark:border-[#242424] dark:bg-[#101010]">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">No posts in this feed yet</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-[#A5A5A5]">
              Create a project brief or portfolio showcase to see real updates here.
            </p>
            <Link
              to="/app/create"
              className="tb-hero-gradient mt-4 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Create Now
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {visiblePosts.map((post) => {
              const isLiked = Boolean(likedIds[post.id]);
              const isSaved = Boolean(savedIds[post.id]);
              const isFollowing = Boolean(followingHandles[post.authorHandle]);
              const avatarInitials =
                post.authorName
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((w) => w[0]?.toUpperCase() || '')
                  .join('') || 'TB';

              return (
                <article
                  key={post.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-[#B85CFF]/40 sm:p-5 dark:border-[#242424] dark:bg-[#101010]"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="tb-story-ring flex h-10 w-10 items-center justify-center rounded-full p-[2px]">
                        <div className="flex h-full w-full items-center justify-center rounded-full bg-white text-xs font-bold text-slate-900 dark:bg-[#151515] dark:text-white">
                          {avatarInitials}
                        </div>
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">{post.authorName}</span>
                          <span className="font-mono text-xs text-slate-500 dark:text-[#A5A5A5]">@{post.authorHandle}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[9px] font-bold tracking-wider ${
                              post.authorRole === 'CLIENT'
                                ? 'bg-[#B85CFF]/15 text-[#B85CFF]'
                                : 'bg-[#00C8F5]/15 text-[#00C8F5]'
                            }`}
                          >
                            {post.authorRole}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-[#A5A5A5]">{post.timestamp}</p>
                      </div>
                    </div>

                    {post.authorHandle !== currentUsername && (
                      <button
                        type="button"
                        onClick={() =>
                          setFollowingHandles((prev) => ({ ...prev, [post.authorHandle]: !prev[post.authorHandle] }))
                        }
                        className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition ${
                          isFollowing
                            ? 'border border-[#242424] bg-[#151515] text-white'
                            : 'bg-[#B85CFF] text-white hover:bg-[#EC45F5]'
                        }`}
                      >
                        <UserPlus className="h-3 w-3" />
                        {isFollowing ? 'Following' : 'Follow'}
                      </button>
                    )}
                  </div>

                  <div className="mt-3.5 space-y-2">
                    <Link
                      to={post.detailLink}
                      className="block text-base font-bold text-slate-900 hover:text-[#B85CFF] dark:text-white"
                    >
                      {post.title}
                    </Link>
                    <p className="text-sm leading-relaxed text-slate-600 dark:text-[#A5A5A5]">{post.content}</p>

                    {post.metaLine && (
                      <p className="text-xs font-medium text-[#00C8F5]">{post.metaLine}</p>
                    )}

                    {post.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {post.tags.map((tag, idx) => (
                          <span
                            key={`${post.id}-tag-${idx}`}
                            className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:border-[#242424] dark:bg-[#151515] dark:text-[#A5A5A5]"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-[#242424]">
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => setLikedIds((prev) => ({ ...prev, [post.id]: !prev[post.id] }))}
                        aria-label="Like post"
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold transition ${
                          isLiked ? 'text-[#EC45F5]' : 'text-slate-500 hover:text-[#EC45F5] dark:text-[#A5A5A5]'
                        }`}
                      >
                        <Heart className={`h-4 w-4 ${isLiked ? 'fill-[#EC45F5]' : ''}`} />
                        <span>{isLiked ? 'Liked' : 'Like'}</span>
                      </button>

                      <Link
                        to={post.chatLink}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 transition hover:text-[#B85CFF] dark:text-[#A5A5A5]"
                      >
                        <MessageCircle className="h-4 w-4" />
                        <span>Comment</span>
                      </Link>

                      <button
                        type="button"
                        onClick={() => void handleShare(post.id, post.detailLink)}
                        aria-label="Share post"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 transition hover:text-[#00C8F5] dark:text-[#A5A5A5]"
                      >
                        {copiedId === post.id ? <Check className="h-4 w-4 text-emerald-400" /> : <Share2 className="h-4 w-4" />}
                        <span>{copiedId === post.id ? 'Copied' : 'Share'}</span>
                      </button>

                      {post.dualAgentLink && (
                        <Link
                          to={post.dualAgentLink}
                          className="inline-flex items-center gap-1 rounded-full border border-[#B85CFF]/30 bg-[#B85CFF]/10 px-2.5 py-0.5 text-[10px] font-semibold text-[#B85CFF] hover:bg-[#B85CFF]/20"
                        >
                          <Bot className="h-3 w-3" />
                          Dual-Agent
                        </Link>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setSavedIds((prev) => ({ ...prev, [post.id]: !prev[post.id] }))}
                      aria-label="Save post"
                      className={`inline-flex items-center text-xs font-semibold transition ${
                        isSaved ? 'text-[#B85CFF]' : 'text-slate-500 hover:text-[#B85CFF] dark:text-[#A5A5A5]'
                      }`}
                    >
                      <Bookmark className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
