import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, CheckCircle2, Loader2, MessageSquare, Search, Settings } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { MyNetworkStories } from '../components/workspace/MyNetworkStories';
import { useAuth } from '../contexts/AuthContext';
import {
  createNetworkStory,
  fetchConnectedFreelancers,
  fetchNetworkStories,
  markStoryViewed,
} from '../services/api';
import type { ConnectedFreelancerItem, NetworkStoryItem } from '../types/clientWorkspace';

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

export function ClientDashboardPage() {
  const { user, profile, session } = useAuth();
  const navigate = useNavigate();
  const accessToken = session?.access_token || '';

  const [connections, setConnections] = useState<ConnectedFreelancerItem[]>([]);
  const [stories, setStories] = useState<NetworkStoryItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHome = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const [connRes, storyRes] = await Promise.all([
        fetchConnectedFreelancers(accessToken),
        fetchNetworkStories(accessToken).catch(() => ({ stories: [] })),
      ]);
      setConnections(connRes.connections || []);
      setStories(storyRes.stories || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your network.');
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void loadHome();
  }, [loadHome]);

  const clientName =
    profile?.full_name || (user?.user_metadata?.full_name as string | undefined) || 'Client';
  const username =
    profile?.username || (user?.user_metadata?.username as string | undefined) || 'client';

  const filteredConnections = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return connections;
    return connections.filter(
      (c) =>
        c.full_name.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q) ||
        c.primary_skill.toLowerCase().includes(q) ||
        c.project_title.toLowerCase().includes(q),
    );
  }, [connections, search]);

  const handleCreateStory = async (caption: string, file: File | null) => {
    if (!accessToken) return;
    await createNetworkStory(accessToken, caption, file);
    const updated = await fetchNetworkStories(accessToken).catch(() => ({ stories: [] }));
    setStories(updated.stories || []);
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
      {/* A. Welcome Header */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#242424] dark:bg-[#101010]">
        <div className="flex min-w-0 items-center gap-3.5">
          {profile?.avatar_url ? (
            <img
              src={profile.avatar_url}
              alt={clientName}
              className="h-14 w-14 shrink-0 rounded-full object-cover ring-2 ring-[#B85CFF]/50"
            />
          ) : (
            <div className="tb-hero-gradient flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white">
              {getInitials(clientName)}
            </div>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold text-slate-900 sm:text-xl dark:text-white">
              Welcome back, @{username}
            </h1>
            <p className="text-xs text-slate-500 dark:text-[#A5A5A5]">
              {clientName} • Your network is growing. Stay connected with your freelancers.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/app/notifications"
            title="Notifications"
            aria-label="Notifications"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-700 hover:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
          >
            <Bell className="h-4 w-4" />
          </Link>
          <Link
            to="/client/settings"
            title="Settings"
            aria-label="Settings"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-700 hover:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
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
          {/* B. MY NETWORK — Instagram/WhatsApp Story-Style Row */}
          <MyNetworkStories
            connections={connections}
            stories={stories}
            onCreateStory={handleCreateStory}
            onMarkViewed={handleMarkViewed}
          />

          {/* C. CONNECTED FREELANCERS — WhatsApp-Style Vertical Contact List */}
          <section aria-label="Connected Freelancers" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Connected Freelancers ({connections.length})
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-[#A5A5A5]">
                  Click a freelancer to view their profile, portfolio, and Message button.
                </p>
              </div>
              <Link
                to="/app/explore?tab=freelancers"
                className="text-xs font-semibold text-[#B85CFF] hover:underline"
              >
                Explore Freelancers →
              </Link>
            </div>

            {/* Search Connected Freelancers */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search connected freelancers by name, @username, or skill…"
                className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-xs text-slate-900 placeholder-slate-400 focus:border-[#B85CFF] focus:outline-none dark:border-[#242424] dark:bg-[#101010] dark:text-white dark:placeholder-zinc-500"
              />
            </div>

            {filteredConnections.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-8 text-center dark:border-[#242424] dark:bg-[#101010]">
                <p className="text-sm font-semibold text-slate-800 dark:text-white">
                  {connections.length === 0 ? 'No connected freelancers yet' : 'No matching freelancers'}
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
                        className="h-12 w-12 shrink-0 rounded-full object-cover"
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
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-400">
                          <CheckCircle2 className="h-3 w-3" /> Connected
                        </span>
                      </div>

                      <p className="truncate text-xs text-[#00C8F5]">
                        @{item.username} • {item.primary_skill}
                      </p>

                      <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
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
                          {item.last_message_at && (
                            <span>{new Date(item.last_message_at).toLocaleDateString()}</span>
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
                            className="inline-flex items-center gap-1 rounded-full border border-[#B85CFF]/50 bg-[#B85CFF]/15 px-2.5 py-0.5 text-[10px] font-semibold text-[#B85CFF] hover:bg-[#B85CFF]/25"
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
