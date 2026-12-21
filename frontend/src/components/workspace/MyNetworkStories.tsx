import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  Loader2,
  MoreVertical,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type {
  NetworkStoryItem,
  StoryHighlightCollection,
} from '../../types/clientWorkspace';

export interface StoryNetworkMember {
  id: string;
  username: string;
  fullName: string;
  avatarUrl?: string | null;
  primarySkill?: string;
}

interface CurrentUserStoryProfile {
  id: string;
  fullName: string;
  username: string;
  avatarUrl?: string | null;
}

interface StoryGroup {
  authorId: string;
  isOwn: boolean;
  fullName: string;
  username: string;
  avatarUrl?: string | null;
  stories: NetworkStoryItem[];
  hasUnseen: boolean;
  latestTimestamp: number;
}

interface MyNetworkStoriesProps {
  currentUser: CurrentUserStoryProfile;
  stories: NetworkStoryItem[];
  networkMembers?: StoryNetworkMember[];
  highlights?: StoryHighlightCollection[];
  onCreateStory: (caption: string, file: File | null) => Promise<void>;
  onMarkViewed: (storyId: string) => void;
  onDeleteStory: (storyId: string) => Promise<void>;
  onAddToHighlight?: (storyId: string, highlightId: string) => Promise<void>;
  onCreateHighlightWithStory?: (title: string, storyId: string) => Promise<void>;
}

const STORY_AUTO_ADVANCE_MS = 6000;

const ACTIVE_VIOLET_RING = 'bg-gradient-to-tr from-[#9333EA] via-[#D65CF5] to-[#A855F7] p-[2.5px]';
const VIEWED_VIOLET_RING = 'bg-[#9333EA]/45 p-[2px]';
const INACTIVE_NEUTRAL_RING = 'bg-slate-200 p-[1.5px] dark:bg-[#2a2a30]';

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

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return diffHr === 1 ? '1 hour ago' : `${diffHr} hours ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  return new Date(ts).toLocaleDateString();
}

export function MyNetworkStories({
  currentUser,
  stories,
  networkMembers = [],
  highlights = [],
  onCreateStory,
  onMarkViewed,
  onDeleteStory,
  onAddToHighlight,
  onCreateHighlightWithStory,
}: MyNetworkStoriesProps) {
  const [showAddModal, setShowAddModal] = useState(false);
  const [caption, setCaption] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [storyError, setStoryError] = useState('');

  // Viewer state: index into grouped stories + index within that user's stories
  const [activeGroupIdx, setActiveGroupIdx] = useState<number | null>(null);
  const [activeStoryIdx, setActiveStoryIdx] = useState(0);
  const [progressPct, setProgressPct] = useState(0);
  const [isPaused, setIsPaused] = useState(false);

  // Story management menu / delete confirmation / highlight modal
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDeleteStory, setConfirmDeleteStory] = useState<NetworkStoryItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const [highlightStory, setHighlightStory] = useState<NetworkStoryItem | null>(null);
  const [newHighlightTitle, setNewHighlightTitle] = useState('');
  const [highlightSaving, setHighlightSaving] = useState(false);
  const [highlightMessage, setHighlightMessage] = useState('');

  // Mouse drag-to-scroll for horizontal story row
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{ active: boolean; startX: number; scrollLeft: number; moved: boolean }>({
    active: false,
    startX: 0,
    scrollLeft: 0,
    moved: false,
  });

  // Preview URL lifecycle
  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Group stories by author_id and order: own -> unseen (newest) -> viewed (newest)
  const { ownGroup, otherGroups, allGroups } = useMemo(() => {
    const byAuthor = new Map<string, NetworkStoryItem[]>();
    for (const st of stories) {
      const aid = String(st.author_id || st.author?.id || '');
      if (!aid) continue;
      const list = byAuthor.get(aid) ?? [];
      list.push(st);
      byAuthor.set(aid, list);
    }

    const toGroup = (authorId: string, list: NetworkStoryItem[], isOwn: boolean): StoryGroup => {
      const ordered = [...list].sort(
        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
      );
      const latest = ordered.reduce(
        (max, item) => Math.max(max, new Date(item.created_at).getTime() || 0),
        0,
      );
      const sample = ordered[ordered.length - 1];
      return {
        authorId,
        isOwn,
        fullName: isOwn ? currentUser.fullName : sample?.author?.full_name || 'Member',
        username: isOwn ? currentUser.username : sample?.author?.username || 'member',
        avatarUrl: isOwn ? currentUser.avatarUrl : sample?.author?.avatar_url,
        stories: ordered,
        hasUnseen: ordered.some((s) => !s.viewed_by_me),
        latestTimestamp: latest,
      };
    };

    const ownList = byAuthor.get(currentUser.id) ?? [];
    const computedOwn = ownList.length > 0 ? toGroup(currentUser.id, ownList, true) : null;

    const others: StoryGroup[] = [];
    for (const [aid, list] of byAuthor.entries()) {
      if (aid === currentUser.id) continue;
      others.push(toGroup(aid, list, false));
    }

    others.sort((a, b) => {
      if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
      return b.latestTimestamp - a.latestTimestamp;
    });

    const combined = computedOwn ? [computedOwn, ...others] : others;
    return { ownGroup: computedOwn, otherGroups: others, allGroups: combined };
  }, [currentUser.avatarUrl, currentUser.fullName, currentUser.id, currentUser.username, stories]);

  // All deduplicated network members (following + accepted connections): active unseen -> active viewed -> inactive
  const allOtherEntries = useMemo(() => {
    const activeByAuthor = new Map<string, { group: StoryGroup; groupIndex: number }>();
    otherGroups.forEach((grp, idx) => {
      activeByAuthor.set(grp.authorId, { group: grp, groupIndex: ownGroup ? idx + 1 : idx });
    });

    const inactive: StoryNetworkMember[] = [];
    const seen = new Set<string>();
    for (const member of networkMembers) {
      if (!member.id || member.id === currentUser.id) continue;
      if (activeByAuthor.has(member.id) || seen.has(member.id)) continue;
      seen.add(member.id);
      inactive.push(member);
    }
    inactive.sort((a, b) => (a.username || '').localeCompare(b.username || ''));

    const entries: Array<
      | {
          kind: 'active';
          id: string;
          username: string;
          fullName: string;
          avatarUrl?: string | null;
          group: StoryGroup;
          groupIndex: number;
        }
      | {
          kind: 'inactive';
          id: string;
          username: string;
          fullName: string;
          avatarUrl?: string | null;
        }
    > = [];

    for (const grp of otherGroups) {
      const info = activeByAuthor.get(grp.authorId);
      if (!info) continue;
      entries.push({
        kind: 'active',
        id: grp.authorId,
        username: grp.username,
        fullName: grp.fullName,
        avatarUrl: grp.avatarUrl,
        group: grp,
        groupIndex: info.groupIndex,
      });
    }

    for (const member of inactive) {
      entries.push({
        kind: 'inactive',
        id: member.id,
        username: member.username,
        fullName: member.fullName,
        avatarUrl: member.avatarUrl,
      });
    }

    return entries;
  }, [currentUser.id, networkMembers, otherGroups, ownGroup]);

  const activeGroup = activeGroupIdx !== null ? allGroups[activeGroupIdx] ?? null : null;
  const activeStory = activeGroup ? activeGroup.stories[activeStoryIdx] ?? null : null;

  const closeViewer = useCallback(() => {
    setActiveGroupIdx(null);
    setActiveStoryIdx(0);
    setMenuOpen(false);
    setConfirmDeleteStory(null);
    setHighlightStory(null);
    setDeleteError('');
    setHighlightMessage('');
    setProgressPct(0);
  }, []);

  const openGroup = useCallback(
    (groupIndex: number, storyIndex = 0) => {
      const grp = allGroups[groupIndex];
      if (!grp || grp.stories.length === 0) return;
      const safeIdx = Math.max(0, Math.min(storyIndex, grp.stories.length - 1));
      setActiveGroupIdx(groupIndex);
      setActiveStoryIdx(safeIdx);
      setMenuOpen(false);
      setProgressPct(0);
      const target = grp.stories[safeIdx];
      if (target && !target.viewed_by_me && !grp.isOwn) {
        onMarkViewed(target.id);
      }
    },
    [allGroups, onMarkViewed],
  );

  const goNext = useCallback(() => {
    if (activeGroupIdx === null || !activeGroup) return;
    if (activeStoryIdx < activeGroup.stories.length - 1) {
      openGroup(activeGroupIdx, activeStoryIdx + 1);
    } else if (activeGroupIdx < allGroups.length - 1) {
      openGroup(activeGroupIdx + 1, 0);
    } else {
      closeViewer();
    }
  }, [activeGroup, activeGroupIdx, activeStoryIdx, allGroups.length, closeViewer, openGroup]);

  const goPrev = useCallback(() => {
    if (activeGroupIdx === null || !activeGroup) return;
    if (activeStoryIdx > 0) {
      openGroup(activeGroupIdx, activeStoryIdx - 1);
    } else if (activeGroupIdx > 0) {
      const prevGrp = allGroups[activeGroupIdx - 1];
      openGroup(activeGroupIdx - 1, Math.max(0, prevGrp.stories.length - 1));
    }
  }, [activeGroup, activeGroupIdx, activeStoryIdx, allGroups, openGroup]);

  // Keyboard navigation inside Story Viewer
  useEffect(() => {
    if (activeGroupIdx === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmDeleteStory || highlightStory) {
        if (e.key === 'Escape') {
          setConfirmDeleteStory(null);
          setHighlightStory(null);
        }
        return;
      }
      if (e.key === 'Escape') {
        closeViewer();
      } else if (e.key === 'ArrowRight') {
        goNext();
      } else if (e.key === 'ArrowLeft') {
        goPrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeGroupIdx, closeViewer, confirmDeleteStory, goNext, goPrev, highlightStory]);

  // Auto-advance timer (paused while menu/dialog open, pointer held, or tab hidden)
  useEffect(() => {
    if (
      activeGroupIdx === null ||
      !activeStory ||
      activeStory.media_type === 'video' ||
      isPaused ||
      menuOpen ||
      confirmDeleteStory ||
      highlightStory
    ) {
      return;
    }

    const startedAt = Date.now() - (progressPct / 100) * STORY_AUTO_ADVANCE_MS;
    const interval = window.setInterval(() => {
      if (document.hidden) return;
      const pct = Math.min(100, ((Date.now() - startedAt) / STORY_AUTO_ADVANCE_MS) * 100);
      setProgressPct(pct);
      if (pct >= 100) {
        window.clearInterval(interval);
        goNext();
      }
    }, 80);

    return () => window.clearInterval(interval);
  }, [activeGroupIdx, activeStory, confirmDeleteStory, goNext, highlightStory, isPaused, menuOpen, progressPct]);

  // Mouse drag-to-scroll handlers
  const handleDragStart = (e: ReactMouseEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    dragStateRef.current = {
      active: true,
      startX: e.pageX - el.offsetLeft,
      scrollLeft: el.scrollLeft,
      moved: false,
    };
  };

  const handleDragMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    const state = dragStateRef.current;
    if (!el || !state.active) return;
    const x = e.pageX - el.offsetLeft;
    const walk = x - state.startX;
    if (Math.abs(walk) > 4) state.moved = true;
    el.scrollLeft = state.scrollLeft - walk;
  };

  const handleDragEnd = () => {
    dragStateRef.current.active = false;
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if ((!caption.trim() && !file) || submitting) return;
    setSubmitting(true);
    setStoryError('');
    try {
      await onCreateStory(caption.trim(), file);
      setCaption('');
      setFile(null);
      setShowAddModal(false);
    } catch (err) {
      setStoryError(err instanceof Error ? err.message : 'Unable to share story.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteStory || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      const targetId = confirmDeleteStory.id;
      await onDeleteStory(targetId);
      setConfirmDeleteStory(null);
      setMenuOpen(false);
      // After deletion, move forward cleanly or close if last story
      if (stories.length <= 1) {
        closeViewer();
      } else if (activeGroup && activeGroup.stories.length <= 1) {
        if (allGroups.length <= 1) closeViewer();
        else openGroup(0, 0);
      } else if (activeGroupIdx !== null) {
        setActiveStoryIdx((idx) => Math.max(0, idx - 1));
        setProgressPct(0);
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete story.');
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveToExistingHighlight = async (highlightId: string) => {
    if (!highlightStory || !onAddToHighlight || highlightSaving) return;
    setHighlightSaving(true);
    setHighlightMessage('');
    try {
      await onAddToHighlight(highlightStory.id, highlightId);
      setHighlightMessage('Added to Highlight!');
      window.setTimeout(() => {
        setHighlightStory(null);
        setHighlightMessage('');
      }, 900);
    } catch (err) {
      setHighlightMessage(err instanceof Error ? err.message : 'Unable to add to highlight.');
    } finally {
      setHighlightSaving(false);
    }
  };

  const handleCreateHighlightSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!highlightStory || !onCreateHighlightWithStory || !newHighlightTitle.trim() || highlightSaving) {
      return;
    }
    setHighlightSaving(true);
    setHighlightMessage('');
    try {
      await onCreateHighlightWithStory(newHighlightTitle.trim(), highlightStory.id);
      setNewHighlightTitle('');
      setHighlightMessage('Created Highlight!');
      window.setTimeout(() => {
        setHighlightStory(null);
        setHighlightMessage('');
      }, 900);
    } catch (err) {
      setHighlightMessage(err instanceof Error ? err.message : 'Unable to create highlight.');
    } finally {
      setHighlightSaving(false);
    }
  };

  return (
    <section
      aria-label="Your Network"
      className="rounded-3xl border border-slate-200 bg-white px-5 py-4 shadow-sm dark:border-[#242424] dark:bg-[#101010]"
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
          YOUR NETWORK
        </h2>
        <Link
          to="/app/explore?tab=freelancers"
          className="text-xs font-semibold text-slate-600 transition hover:text-[#00C8F5] dark:text-zinc-300 dark:hover:text-[#00C8F5]"
        >
          Discover →
        </Link>
      </div>

      {/* Horizontal single-row network templates: Your story (complete violet gradient circle) + ALL connections */}
      <div
        ref={scrollRef}
        onMouseDown={handleDragStart}
        onMouseMove={handleDragMove}
        onMouseUp={handleDragEnd}
        onMouseLeave={handleDragEnd}
        className="story-scroll-container flex cursor-grab select-none items-start gap-3 sm:gap-4 active:cursor-grabbing"
      >
        {/* 1. First item: ALWAYS the logged-in user's "Your story" */}
        <div className="flex w-[76px] shrink-0 flex-col items-center rounded-2xl p-1.5 text-center transition duration-200 hover:bg-slate-100/80 sm:w-[84px] dark:hover:bg-white/[0.05]">
          <button
            type="button"
            onClick={() => {
              if (dragStateRef.current.moved) return;
              if (ownGroup) openGroup(0, 0);
              else setShowAddModal(true);
            }}
            aria-label={ownGroup ? 'View Your story' : 'Add to Your story'}
            className="group relative flex flex-col items-center focus:outline-none"
          >
            <div className={`rounded-full transition duration-200 group-hover:scale-105 ${ACTIVE_VIOLET_RING}`}>
              {currentUser.avatarUrl ? (
                <img
                  src={currentUser.avatarUrl}
                  alt={currentUser.fullName}
                  draggable={false}
                  className="h-12 w-12 rounded-full border-2 border-white object-cover sm:h-14 sm:w-14 dark:border-[#101010]"
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-white bg-gradient-to-tr from-[#9333EA] to-[#D65CF5] text-xs font-bold text-white sm:h-14 sm:w-14 dark:border-[#101010]">
                  {getInitials(currentUser.fullName || currentUser.username)}
                </div>
              )}
            </div>

            {!ownGroup && (
              <span
                aria-hidden="true"
                className="absolute -bottom-0.5 -right-0.5 flex h-[19px] w-[19px] items-center justify-center rounded-full border-2 border-white bg-[#A855F7] text-white shadow-sm dark:border-[#101010]"
              >
                <Plus className="h-2.5 w-2.5" strokeWidth={3} />
              </span>
            )}
          </button>

          <span className="mt-2 w-full truncate text-[11px] font-medium text-slate-800 dark:text-zinc-200">
            Your story
          </span>
        </div>

        {/* 2. ALL following & connected member templates (neutral initials + violet plus when inactive; complete violet ring when active) */}
        {allOtherEntries.map((entry) => {
          const isActive = entry.kind === 'active';
          const ringClass = isActive
            ? entry.group.hasUnseen
              ? ACTIVE_VIOLET_RING
              : VIEWED_VIOLET_RING
            : INACTIVE_NEUTRAL_RING;

          const avatarNode = (
            <div className="relative">
              <div className={`rounded-full transition duration-200 group-hover:scale-105 ${ringClass}`}>
                {entry.avatarUrl ? (
                  <img
                    src={entry.avatarUrl}
                    alt={entry.fullName || entry.username}
                    draggable={false}
                    className="h-12 w-12 rounded-full border-2 border-white object-cover sm:h-14 sm:w-14 dark:border-[#101010]"
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-white bg-slate-100 text-xs font-semibold tracking-wide text-slate-800 sm:h-14 sm:w-14 dark:border-[#101010] dark:bg-[#1a1a1f] dark:text-zinc-100">
                    {getInitials(entry.fullName || entry.username)}
                  </div>
                )}
              </div>
              {!isActive && (
                <span
                  aria-hidden="true"
                  className="absolute -bottom-0.5 -right-0.5 flex h-[19px] w-[19px] items-center justify-center rounded-full border-2 border-white bg-[#A855F7] text-white shadow-sm dark:border-[#101010]"
                >
                  <Plus className="h-2.5 w-2.5" strokeWidth={3} />
                </span>
              )}
            </div>
          );

          if (entry.kind === 'active') {
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => {
                  if (dragStateRef.current.moved) return;
                  openGroup(entry.groupIndex, 0);
                }}
                aria-label={`View @${entry.username}'s story`}
                className="group flex w-[76px] shrink-0 flex-col items-center rounded-2xl p-1.5 text-center transition duration-200 hover:bg-slate-100/80 focus:outline-none sm:w-[84px] dark:hover:bg-white/[0.05]"
              >
                {avatarNode}
                <span className="mt-2 w-full truncate text-[11px] font-medium text-slate-900 dark:text-zinc-100">
                  @{entry.username}
                </span>
              </button>
            );
          }

          return (
            <Link
              key={entry.id}
              to={`/app/freelancers/${encodeURIComponent(entry.username)}`}
              onClick={(e) => {
                if (dragStateRef.current.moved) e.preventDefault();
              }}
              aria-label={`Open @${entry.username}'s profile`}
              className="group flex w-[76px] shrink-0 flex-col items-center rounded-2xl p-1.5 text-center transition duration-200 hover:bg-slate-100/80 focus:outline-none sm:w-[84px] dark:hover:bg-white/[0.05]"
            >
              {avatarNode}
              <span className="mt-2 w-full truncate text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                @{entry.username}
              </span>
            </Link>
          );
        })}

        {/* Empty network guidance when user has no connections or following yet */}
        {allOtherEntries.length === 0 && (
          <div className="flex min-w-[180px] items-center self-center px-1 text-xs text-slate-500 dark:text-zinc-400">
            <span>
              Connect with people to see their stories here.{' '}
              <Link to="/app/explore?tab=freelancers" className="font-semibold text-[#A855F7] hover:underline">
                Discover
              </Link>
            </span>
          </div>
        )}
      </div>

      {/* Add Story Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Create Story"
        >
          <form
            onSubmit={(e) => void handleCreateSubmit(e)}
            className="w-full max-w-md space-y-4 rounded-3xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl dark:border-[#242424] dark:bg-[#101010] dark:text-white"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Share to Your Story</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close"
                className="rounded-full p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {previewUrl && file && (
              <div className="relative flex justify-center overflow-hidden rounded-2xl border border-slate-200 bg-black/90 p-2 dark:border-[#242424]">
                {file.type.startsWith('video/') ? (
                  <video src={previewUrl} controls className="max-h-56 rounded-xl" />
                ) : (
                  <img src={previewUrl} alt="Story preview" className="max-h-56 rounded-xl object-contain" />
                )}
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  aria-label="Remove selected media"
                  className="absolute right-3 top-3 rounded-full bg-black/70 p-1.5 text-white hover:bg-black"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            <textarea
              rows={3}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Share a quick project update or status…"
              className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 placeholder-slate-400 focus:border-[#B85CFF] focus:outline-none dark:border-[#242424] dark:bg-[#151515] dark:text-white dark:placeholder-zinc-500"
            />

            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-600 transition hover:border-[#00C8F5] dark:border-[#242424] dark:bg-[#151515] dark:text-zinc-300">
              <Upload className="h-4 w-4 text-[#00C8F5]" />
              <span className="truncate">
                {file ? file.name : 'Upload image or short video (optional)'}
              </span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,video/mp4,video/webm"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="hidden"
              />
            </label>

            {storyError && (
              <p role="alert" className="text-xs font-medium text-rose-500 dark:text-rose-300">
                {storyError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                disabled={submitting}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 disabled:opacity-50 dark:border-[#242424] dark:text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || (!caption.trim() && !file)}
                className="tb-hero-gradient inline-flex items-center gap-1.5 rounded-xl px-5 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {submitting ? 'Sharing…' : 'Share Story'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Full-Screen Instagram-Style Story Viewer */}
      {activeGroup && activeStory && activeGroupIdx !== null && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 p-3 text-white sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Story by @${activeGroup.username}`}
          onPointerDown={() => setIsPaused(true)}
          onPointerUp={() => setIsPaused(false)}
          onPointerLeave={() => setIsPaused(false)}
        >
          <div className="relative flex w-full max-w-md flex-1 flex-col overflow-hidden rounded-3xl border border-white/10 bg-[#101010] shadow-2xl">
            {/* Segmented Progress Bars */}
            <div className="absolute inset-x-0 top-0 z-20 flex gap-1 px-3 pt-3">
              {activeGroup.stories.map((st, idx) => {
                const width =
                  idx < activeStoryIdx ? 100 : idx === activeStoryIdx ? progressPct : 0;
                return (
                  <div
                    key={st.id}
                    className="h-1 flex-1 overflow-hidden rounded-full bg-white/25"
                  >
                    <div
                      className="h-full rounded-full bg-white transition-[width] duration-75 ease-linear"
                      style={{ width: `${width}%` }}
                    />
                  </div>
                );
              })}
            </div>

            {/* Header: Avatar, Username, Relative Time, Own-Story Menu & Close */}
            <div className="relative z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/75 to-transparent px-4 pb-3 pt-6">
              <div className="flex min-w-0 items-center gap-2.5">
                {activeGroup.avatarUrl ? (
                  <img
                    src={activeGroup.avatarUrl}
                    alt={activeGroup.fullName}
                    className="h-9 w-9 shrink-0 rounded-full object-cover ring-2 ring-[#B85CFF]/60"
                  />
                ) : (
                  <div className="tb-hero-gradient flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white">
                    {getInitials(activeGroup.fullName)}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-white">
                    @{activeGroup.username}
                  </p>
                  <p className="text-[11px] text-white/70">
                    {formatRelativeTime(activeStory.created_at)}
                  </p>
                </div>
              </div>

              <div className="relative flex items-center gap-1">
                {activeGroup.isOwn && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuOpen((prev) => !prev);
                      }}
                      aria-label="Story options"
                      className="rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>

                    {menuOpen && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute right-10 top-10 z-30 w-48 overflow-hidden rounded-2xl border border-[#2A2A2A] bg-[#161616] py-1 shadow-2xl"
                      >
                        {(onAddToHighlight || onCreateHighlightWithStory) && (
                          <button
                            type="button"
                            onClick={() => {
                              setMenuOpen(false);
                              setHighlightStory(activeStory);
                              setHighlightMessage('');
                            }}
                            className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-xs font-medium text-white hover:bg-white/10"
                          >
                            <BookmarkPlus className="h-4 w-4 text-[#00C8F5]" />
                            Add to Highlights
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            setDeleteError('');
                            setConfirmDeleteStory(activeStory);
                          }}
                          className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-xs font-medium text-rose-400 hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-4 w-4" />
                          Delete Story
                        </button>
                        <button
                          type="button"
                          onClick={() => setMenuOpen(false)}
                          className="flex w-full items-center gap-2.5 border-t border-white/10 px-4 py-2.5 text-left text-xs text-zinc-400 hover:bg-white/5"
                        >
                          <X className="h-3.5 w-3.5" />
                          Close menu
                        </button>
                      </div>
                    )}
                  </>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeViewer();
                  }}
                  aria-label="Close story viewer"
                  className="rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Story Content + Left/Right Click Navigation Zones */}
            <div className="relative flex flex-1 flex-col items-center justify-center p-5">
              {/* Click left third -> previous */}
              <button
                type="button"
                aria-label="Previous story"
                onClick={(e) => {
                  e.stopPropagation();
                  goPrev();
                }}
                className="absolute inset-y-0 left-0 z-10 w-1/3 cursor-pointer bg-transparent"
              />
              {/* Click right third -> next */}
              <button
                type="button"
                aria-label="Next story"
                onClick={(e) => {
                  e.stopPropagation();
                  goNext();
                }}
                className="absolute inset-y-0 right-0 z-10 w-1/3 cursor-pointer bg-transparent"
              />

              {activeStory.media_url && activeStory.media_type === 'image' && (
                <img
                  src={activeStory.media_url}
                  alt={activeStory.caption || 'Story image'}
                  className="max-h-[60vh] rounded-2xl object-contain"
                />
              )}
              {activeStory.media_url && activeStory.media_type === 'video' && (
                <video
                  src={activeStory.media_url}
                  controls
                  autoPlay
                  onEnded={goNext}
                  className="relative z-20 max-h-[60vh] rounded-2xl"
                />
              )}
              {activeStory.caption && (
                <p className="mt-4 max-w-sm text-center text-sm leading-relaxed text-zinc-100">
                  {activeStory.caption}
                </p>
              )}
            </div>

            {/* Footer navigation buttons */}
            <div className="relative z-20 flex items-center justify-between border-t border-white/10 px-4 py-3 text-xs text-zinc-400">
              <button
                type="button"
                disabled={activeGroupIdx === 0 && activeStoryIdx === 0}
                onClick={(e) => {
                  e.stopPropagation();
                  goPrev();
                }}
                className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1.5 text-white disabled:opacity-30"
              >
                <ChevronLeft className="h-4 w-4" /> Prev
              </button>
              <span>
                {activeStoryIdx + 1} / {activeGroup.stories.length}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goNext();
                }}
                className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1.5 text-white"
              >
                Next <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Delete Story Confirmation Dialog */}
          {confirmDeleteStory && (
            <div
              onClick={(e) => e.stopPropagation()}
              role="alertdialog"
              aria-modal="true"
              className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
            >
              <div className="w-full max-w-sm space-y-4 rounded-3xl border border-[#2A2A2A] bg-[#141414] p-6 text-white shadow-2xl">
                <h3 className="text-base font-bold">Delete Story?</h3>
                <p className="text-xs leading-relaxed text-zinc-300">
                  This active story will be permanently removed. Any copy saved inside your
                  Highlights will remain preserved unless you remove it there.
                </p>
                {deleteError && <p className="text-xs text-rose-400">{deleteError}</p>}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setConfirmDeleteStory(null)}
                    className="rounded-xl border border-[#2A2A2A] px-4 py-2 text-xs text-zinc-300 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleConfirmDelete()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                  >
                    {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {deleting ? 'Deleting…' : 'Delete'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Add to Highlights Dialog */}
          {highlightStory && (
            <div
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
            >
              <div className="w-full max-w-sm space-y-4 rounded-3xl border border-[#2A2A2A] bg-[#141414] p-6 text-white shadow-2xl">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold">Add to Highlights</h3>
                  <button
                    type="button"
                    onClick={() => setHighlightStory(null)}
                    aria-label="Close"
                    className="rounded-full p-1 text-zinc-400 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {highlights.length > 0 && onAddToHighlight && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                      Existing Collections
                    </p>
                    <div className="max-h-40 space-y-1 overflow-y-auto">
                      {highlights.map((h) => (
                        <button
                          key={h.id}
                          type="button"
                          disabled={highlightSaving}
                          onClick={() => void handleSaveToExistingHighlight(h.id)}
                          className="flex w-full items-center justify-between rounded-xl border border-[#2A2A2A] bg-[#1A1A1A] px-3 py-2 text-left text-xs font-medium text-white hover:border-[#B85CFF] disabled:opacity-50"
                        >
                          <span className="truncate">{h.title}</span>
                          <span className="text-[10px] text-zinc-400">{h.items.length} items</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {onCreateHighlightWithStory && (
                  <form onSubmit={(e) => void handleCreateHighlightSubmit(e)} className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                      New Collection
                    </p>
                    <input
                      type="text"
                      value={newHighlightTitle}
                      onChange={(e) => setNewHighlightTitle(e.target.value)}
                      maxLength={60}
                      placeholder="e.g. Product Launches"
                      className="w-full rounded-xl border border-[#2A2A2A] bg-[#1A1A1A] px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-[#B85CFF] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={highlightSaving || !newHighlightTitle.trim()}
                      className="tb-hero-gradient inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {highlightSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Create & Add Story
                    </button>
                  </form>
                )}

                {highlightMessage && (
                  <p className="text-center text-xs font-medium text-[#00C8F5]">
                    {highlightMessage}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
