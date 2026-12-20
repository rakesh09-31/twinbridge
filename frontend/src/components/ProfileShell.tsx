import { useState, type ReactNode } from 'react';
import {
  Bookmark,
  ExternalLink,
  FolderKanban,
  Grid,
  Heart,
  Layers,
  Loader2,
  MessageCircle,
  Pencil,
  Settings,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatRelativeTime } from './workspace/MyNetworkStories';
import type { UserRole } from '../types/auth';
import type { PortfolioItem, ProjectStatus } from '../types/portal';
import type { FollowUserItem, SocialPostItem } from '../types/social';
import { getProjectStatusBadge } from '../utils/format';

export type ProfileContentTab = 'posts' | 'projects' | 'portfolios' | 'saved';

export interface ProfileProjectCardItem {
  id: string;
  title: string;
  type: string;
  status: ProjectStatus;
  subtitle?: string;
  to: string;
}

interface ProfileShellProps {
  userId: string;
  fullName: string;
  username: string;
  avatarUrl?: string | null;
  role: UserRole;
  professionalTitle?: string;
  tags: string[];
  settingsTo: string;
  posts: SocialPostItem[];
  projects: ProfileProjectCardItem[];
  portfolios: PortfolioItem[];
  followersCount: number;
  followingCount: number;
  onOpenFollowers: () => Promise<FollowUserItem[]>;
  onOpenFollowing: () => Promise<FollowUserItem[]>;
  isOwner: boolean;
  managePortfolioTo?: string;
  editForm: ReactNode;
  editOpen: boolean;
  onSetEditOpen: (open: boolean) => void;
}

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

export function ProfileShell({
  fullName,
  username,
  avatarUrl,
  role,
  professionalTitle,
  tags,
  settingsTo,
  posts,
  projects,
  portfolios,
  followersCount,
  followingCount,
  onOpenFollowers,
  onOpenFollowing,
  isOwner,
  managePortfolioTo,
  editForm,
  editOpen,
  onSetEditOpen,
}: ProfileShellProps) {
  const [activeTab, setActiveTab] = useState<ProfileContentTab>('posts');
  const [listModalTitle, setListModalTitle] = useState<'Followers' | 'Following' | null>(null);
  const [listUsers, setListUsers] = useState<FollowUserItem[]>([]);
  const [listLoading, setListLoading] = useState(false);

  const openListModal = async (kind: 'Followers' | 'Following') => {
    setListModalTitle(kind);
    setListLoading(true);
    try {
      const users = kind === 'Followers' ? await onOpenFollowers() : await onOpenFollowing();
      setListUsers(users);
    } catch {
      setListUsers([]);
    } finally {
      setListLoading(false);
    }
  };

  const tabs: Array<{ id: ProfileContentTab; label: string; icon: ReactNode }> = [
    { id: 'posts', label: 'Posts', icon: <Grid className="h-3.5 w-3.5" /> },
    { id: 'projects', label: 'Projects', icon: <FolderKanban className="h-3.5 w-3.5" /> },
    { id: 'portfolios', label: 'Portfolios', icon: <Layers className="h-3.5 w-3.5" /> },
    ...(isOwner ? [{ id: 'saved' as const, label: 'Saved', icon: <Bookmark className="h-3.5 w-3.5" /> }] : []),
  ];

  return (
    <div className="mx-auto w-full max-w-[760px] space-y-4">
      {/* Compact Centered Profile Card */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-[#242424] dark:bg-[#101010]">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={fullName || username}
                className="h-16 w-16 shrink-0 rounded-full object-cover ring-2 ring-[#A855F7]/35 sm:h-20 sm:w-20"
              />
            ) : (
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-gradient-to-tr from-[#9333EA] to-[#D65CF5] text-lg font-bold text-white ring-2 ring-[#A855F7]/30 sm:h-20 sm:w-20 sm:text-xl">
                {getInitials(fullName || username)}
              </div>
            )}

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-lg font-bold text-slate-900 sm:text-xl dark:text-white">
                  {fullName || `@${username}`}
                </h1>
                <span className="rounded-full bg-[#A855F7]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#A855F7]">
                  {role}
                </span>
              </div>
              <p className="truncate font-mono text-xs text-slate-500 dark:text-zinc-400">
                @{username}
              </p>
              {professionalTitle && (
                <p className="mt-1 truncate text-xs font-medium text-slate-700 dark:text-zinc-200">
                  {professionalTitle}
                </p>
              )}
            </div>
          </div>

          {isOwner && (
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => onSetEditOpen(true)}
                aria-label="Edit profile"
                title="Edit Profile"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-[#A855F7] hover:text-[#A855F7] dark:border-[#242424] dark:bg-[#16161a] dark:text-zinc-200"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <Link
                to={settingsTo}
                aria-label="Profile settings"
                title="Settings"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-[#A855F7] hover:text-[#A855F7] dark:border-[#242424] dark:bg-[#16161a] dark:text-zinc-200"
              >
                <Settings className="h-4 w-4" />
              </Link>
            </div>
          )}
        </div>

        {/* Compact Skill / Interest Tags */}
        {tags.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {tags.slice(0, 6).map((tag) => (
              <span
                key={tag}
                className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:border-[#242424] dark:bg-[#16161a] dark:text-zinc-300"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        {/* Separate Horizontal Statistics Row */}
        <div className="mt-5 grid grid-cols-4 divide-x divide-slate-200 border-t border-slate-200 pt-4 text-center dark:divide-[#242424] dark:border-[#242424]">
          <button
            type="button"
            onClick={() => setActiveTab('posts')}
            className="transition hover:opacity-80"
          >
            <p className="text-base font-bold text-slate-900 sm:text-lg dark:text-white">{posts.length}</p>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">Posts</p>
          </button>
          <button
            type="button"
            onClick={() => void openListModal('Followers')}
            className="transition hover:opacity-80"
          >
            <p className="text-base font-bold text-slate-900 sm:text-lg dark:text-white">{followersCount}</p>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">Followers</p>
          </button>
          <button
            type="button"
            onClick={() => void openListModal('Following')}
            className="transition hover:opacity-80"
          >
            <p className="text-base font-bold text-slate-900 sm:text-lg dark:text-white">{followingCount}</p>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">Following</p>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('projects')}
            className="transition hover:opacity-80"
          >
            <p className="text-base font-bold text-slate-900 sm:text-lg dark:text-white">{projects.length}</p>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">Projects</p>
          </button>
        </div>
      </section>

      {/* Four Content Tabs */}
      <nav
        aria-label="Profile content tabs"
        className="grid grid-cols-4 rounded-2xl border border-slate-200 bg-white p-1 dark:border-[#242424] dark:bg-[#101010]"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`relative flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-xs font-semibold transition ${
                active
                  ? 'text-[#A855F7]'
                  : 'text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              {tab.icon}
              <span className="truncate">{tab.label}</span>
              {active && (
                <span className="absolute inset-x-4 bottom-0 h-0.5 rounded-full bg-[#A855F7]" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Tab Content */}
      {activeTab === 'posts' && (
        <section className="space-y-3">
          {posts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-zinc-400">
              No posts published yet.
            </div>
          ) : (
            posts.map((post) => (
              <article
                key={post.id}
                className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 dark:border-[#242424] dark:bg-[#101010]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full bg-[#A855F7]/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-[#A855F7]">
                    {post.post_type}
                  </span>
                  <span className="text-[11px] text-slate-400 dark:text-zinc-500">
                    {formatRelativeTime(post.created_at)}
                  </span>
                </div>
                {post.title && (
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">{post.title}</h3>
                )}
                <p className="whitespace-pre-line text-xs leading-relaxed text-slate-700 dark:text-zinc-200">
                  {post.content}
                </p>
                {post.media_url && post.media_type === 'image' && (
                  <img src={post.media_url} alt={post.title || 'Post'} className="max-h-64 w-full rounded-xl object-cover" />
                )}
                <div className="flex items-center gap-4 pt-1 text-[11px] text-slate-500 dark:text-zinc-400">
                  <span className="inline-flex items-center gap-1">
                    <Heart className="h-3.5 w-3.5" /> {post.likes_count}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MessageCircle className="h-3.5 w-3.5" /> {post.comments.length}
                  </span>
                </div>
              </article>
            ))
          )}
        </section>
      )}

      {activeTab === 'projects' && (
        <section className="space-y-3">
          {projects.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-zinc-400">
              No projects yet.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {projects.map((p) => (
                <Link
                  key={p.id}
                  to={p.to}
                  className="rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-[#A855F7]/60 hover:bg-purple-500/[0.025] dark:border-[#242424] dark:bg-[#101010] dark:hover:bg-[#A855F7]/[0.05]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">{p.title}</h3>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${getProjectStatusBadge(p.status)}`}>
                      {p.status.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#00C8F5]">{p.type || 'Not specified'}</p>
                  {p.subtitle && (
                    <p className="mt-1 truncate text-[11px] text-slate-500 dark:text-zinc-400">{p.subtitle}</p>
                  )}
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === 'portfolios' && (
        <section className="space-y-3">
          {isOwner && managePortfolioTo && (
            <div className="flex justify-end">
              <Link
                to={managePortfolioTo}
                className="rounded-xl border border-[#A855F7]/40 bg-[#A855F7]/10 px-3 py-1.5 text-xs font-semibold text-[#A855F7] hover:bg-[#A855F7]/20"
              >
                Manage Portfolio
              </Link>
            </div>
          )}
          {portfolios.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-zinc-400">
              No portfolio items added yet.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {portfolios.map((item) => (
                <article
                  key={item.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-[#242424] dark:bg-[#101010]"
                >
                  <span className="rounded-full bg-[#A855F7]/15 px-2 py-0.5 text-[10px] font-semibold text-[#A855F7]">
                    {item.category}
                  </span>
                  <h3 className="mt-2 text-sm font-bold text-slate-900 dark:text-white">{item.title}</h3>
                  <p className="mt-1 line-clamp-2 text-xs text-slate-600 dark:text-zinc-400">{item.description}</p>
                  {item.skills_used.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {item.skills_used.slice(0, 4).map((s) => (
                        <span key={s} className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-[#16161a] dark:text-zinc-400">
                          {s}
                        </span>
                      ))}
                    </div>
                  )}
                  {item.project_url && (
                    <a
                      href={item.project_url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-[#00C8F5] hover:underline"
                    >
                      View Work <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === 'saved' && isOwner && (
        <section className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-zinc-400">
          <Bookmark className="mx-auto mb-2 h-6 w-6 text-[#A855F7]/70" />
          <p className="font-semibold text-slate-700 dark:text-zinc-200">Your saved items are private</p>
          <p className="mt-1">Only you can view saved posts and bookmarked references here.</p>
        </section>
      )}

      {/* Followers / Following Modal */}
      {listModalTitle && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm space-y-3 rounded-3xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl dark:border-[#242424] dark:bg-[#101010] dark:text-white">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">{listModalTitle}</h3>
              <button
                type="button"
                onClick={() => setListModalTitle(null)}
                aria-label="Close"
                className="rounded-full p-1 text-slate-400 hover:text-slate-800 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {listLoading ? (
              <div className="flex items-center justify-center py-6 text-xs text-slate-400">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#A855F7]" /> Loading…
              </div>
            ) : listUsers.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">No users yet.</p>
            ) : (
              <div className="chat-scroll-hidden max-h-72 space-y-2 overflow-y-auto">
                {listUsers.map((u) => (
                  <Link
                    key={u.id}
                    to={`/app/freelancers/${encodeURIComponent(u.username)}`}
                    onClick={() => setListModalTitle(null)}
                    className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5 transition hover:border-[#A855F7] dark:border-[#242424] dark:bg-[#16161a]"
                  >
                    {u.avatar_url ? (
                      <img src={u.avatar_url} alt={u.full_name} className="h-9 w-9 rounded-full object-cover" />
                    ) : (
                      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#A855F7]/20 text-[11px] font-bold text-[#A855F7]">
                        {getInitials(u.full_name)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold">{u.full_name}</p>
                      <p className="truncate text-[11px] text-[#00C8F5]">
                        @{u.username} {u.primary_skill ? `• ${u.primary_skill}` : u.role ? `• ${u.role}` : ''}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Edit Profile Modal (Reuses existing profile editing form) */}
      {editOpen && isOwner && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Profile"
        >
          <div className="chat-scroll-hidden max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl dark:border-[#242424] dark:bg-[#101010] dark:text-white">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold">Edit Profile</h2>
              <button
                type="button"
                onClick={() => onSetEditOpen(false)}
                aria-label="Close edit profile"
                className="rounded-full p-1 text-slate-400 hover:text-slate-800 dark:hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {editForm}
          </div>
        </div>
      )}
    </div>
  );
}
