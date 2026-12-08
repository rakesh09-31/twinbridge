import { useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Plus, Upload, X } from 'lucide-react';
import type { ConnectedFreelancerItem, NetworkStoryItem } from '../../types/clientWorkspace';

interface MyNetworkStoriesProps {
  connections: ConnectedFreelancerItem[];
  stories: NetworkStoryItem[];
  onCreateStory: (caption: string, file: File | null) => Promise<void>;
  onMarkViewed: (storyId: string) => void;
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

export function MyNetworkStories({
  connections,
  stories,
  onCreateStory,
  onMarkViewed,
}: MyNetworkStoriesProps) {
  const [showAddModal, setShowAddModal] = useState(false);
  const [caption, setCaption] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [storyError, setStoryError] = useState('');
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const uniqueConnections = Array.from(
    new Map(connections.map((c) => [c.freelancer_id, c])).values(),
  );

  const handleOpenStory = (storyIdx: number) => {
    setViewerIndex(storyIdx);
    const st = stories[storyIdx];
    if (st && !st.viewed_by_me) {
      onMarkViewed(st.id);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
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
      setStoryError(err instanceof Error ? err.message : 'Unable to post story.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeStory = viewerIndex !== null ? stories[viewerIndex] : null;

  return (
    <section aria-label="My Network" className="space-y-3">
      <h2 className="px-1 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
        MY NETWORK
      </h2>

      <div className="flex gap-4 overflow-x-auto pb-2">
        {/* First Circle: Add Story */}
        <button
          type="button"
          onClick={() => setShowAddModal(true)}
          className="group flex w-20 shrink-0 flex-col items-center text-center"
        >
          <div className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-dashed border-[#B85CFF] bg-[#B85CFF]/10 text-[#B85CFF] transition group-hover:scale-105">
            <Plus className="h-6 w-6" />
          </div>
          <span className="mt-1.5 w-full truncate text-[11px] font-semibold text-slate-900 dark:text-white">
            Add Story
          </span>
        </button>

        {/* Active Stories */}
        {stories.map((st, idx) => (
          <button
            key={st.id}
            type="button"
            onClick={() => handleOpenStory(idx)}
            className="group flex w-20 shrink-0 flex-col items-center text-center"
          >
            <div
              className={`rounded-full p-[2.5px] transition group-hover:scale-105 ${
                st.viewed_by_me
                  ? 'bg-zinc-600/50'
                  : 'bg-gradient-to-tr from-[#B85CFF] via-[#EC45F5] to-[#00C8F5]'
              }`}
            >
              {st.author.avatar_url ? (
                <img
                  src={st.author.avatar_url}
                  alt={st.author.full_name}
                  className="h-14 w-14 rounded-full border-2 border-[#050505] object-cover"
                />
              ) : (
                <div className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-[#050505] bg-[#151515] text-xs font-bold text-white">
                  {getInitials(st.author.full_name)}
                </div>
              )}
            </div>
            <span className="mt-1.5 w-full truncate text-[11px] font-semibold text-slate-900 dark:text-white">
              @{st.author.username || st.author.full_name.split(' ')[0]}
            </span>
          </button>
        ))}

        {/* Connected Freelancers without an active story yet */}
        {uniqueConnections
          .filter((c) => !stories.some((s) => s.author_id === c.freelancer_id))
          .map((c) => (
            <div
              key={c.freelancer_id}
              className="flex w-20 shrink-0 flex-col items-center text-center opacity-85"
            >
              <div className="rounded-full border-2 border-slate-300 p-[2px] dark:border-[#2A2A2A]">
                {c.avatar_url ? (
                  <img
                    src={c.avatar_url}
                    alt={c.full_name}
                    className="h-14 w-14 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#151515] text-xs font-bold text-white">
                    {getInitials(c.full_name)}
                  </div>
                )}
              </div>
              <span className="mt-1.5 w-full truncate text-[11px] font-medium text-slate-700 dark:text-zinc-300">
                @{c.username}
              </span>
            </div>
          ))}
      </div>

      {/* Add Story Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-md space-y-4 rounded-3xl border border-[#242424] bg-[#101010] p-6 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Add to My Network Story</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-full p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <textarea
              rows={3}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Share a quick project update or status…"
              className="w-full rounded-2xl border border-[#242424] bg-[#151515] p-3 text-xs text-white placeholder-zinc-500 focus:border-[#B85CFF] focus:outline-none"
            />

            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-[#242424] bg-[#151515] p-4 text-xs text-zinc-300 hover:border-[#00C8F5]">
              <Upload className="h-4 w-4 text-[#00C8F5]" />
              <span>{file ? file.name : 'Upload image or short video (optional)'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,video/mp4,video/webm"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="hidden"
              />
            </label>

            {storyError && <p className="text-xs text-rose-300">{storyError}</p>}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-xl border border-[#242424] px-4 py-2 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || (!caption.trim() && !file)}
                className="tb-hero-gradient rounded-xl px-5 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {submitting ? 'Posting…' : 'Post Story'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Full-Screen Story Viewer */}
      {activeStory && viewerIndex !== null && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 p-4 text-white">
          <div className="flex w-full max-w-md items-center justify-between pb-4">
            <div>
              <p className="text-sm font-bold">{activeStory.author.full_name}</p>
              <p className="text-xs text-[#00C8F5]">@{activeStory.author.username}</p>
            </div>
            <button
              type="button"
              onClick={() => setViewerIndex(null)}
              className="rounded-full bg-white/10 p-2 hover:bg-white/20"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="relative flex w-full max-w-md flex-1 flex-col items-center justify-center overflow-hidden rounded-3xl border border-[#242424] bg-[#101010] p-6">
            {activeStory.media_url && activeStory.media_type === 'image' && (
              <img
                src={activeStory.media_url}
                alt={activeStory.caption}
                className="max-h-[60vh] rounded-2xl object-contain"
              />
            )}
            {activeStory.media_url && activeStory.media_type === 'video' && (
              <video
                src={activeStory.media_url}
                controls
                autoPlay
                className="max-h-[60vh] rounded-2xl"
              />
            )}
            {activeStory.caption && (
              <p className="mt-4 text-center text-sm leading-relaxed text-zinc-100">
                {activeStory.caption}
              </p>
            )}
          </div>

          <div className="mt-4 flex items-center gap-4">
            <button
              type="button"
              disabled={viewerIndex <= 0}
              onClick={() => handleOpenStory(viewerIndex - 1)}
              className="rounded-full border border-[#242424] bg-[#151515] p-2 disabled:opacity-30"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <span className="text-xs text-zinc-400">
              {viewerIndex + 1} / {stories.length}
            </span>
            <button
              type="button"
              disabled={viewerIndex >= stories.length - 1}
              onClick={() => handleOpenStory(viewerIndex + 1)}
              className="rounded-full border border-[#242424] bg-[#151515] p-2 disabled:opacity-30"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
