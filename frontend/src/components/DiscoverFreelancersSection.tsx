import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Layers, Loader2, MapPin, MessageSquare, Search, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { discoverFreelancers } from '../services/api';
import type { PublicFreelancerProfile } from '../types/portal';

interface DiscoverFreelancersSectionProps {
  compact?: boolean;
  limit?: number;
  showFilters?: boolean;
}

export function DiscoverFreelancersSection({
  compact = false,
  limit = 50,
  showFilters = true,
}: DiscoverFreelancersSectionProps) {
  const { session, role } = useAuth();
  const [freelancers, setFreelancers] = useState<PublicFreelancerProfile[]>([]);
  const [search, setSearch] = useState('');
  const [skillFilter, setSkillFilter] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [sortBy, setSortBy] = useState<'completion' | 'name'>('completion');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadFreelancers = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await discoverFreelancers(session.access_token, {
        search,
        skill: skillFilter,
        location: locationFilter,
        sort: sortBy,
        limit,
      });
      setFreelancers(res.freelancers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load freelancers.');
    } finally {
      setLoading(false);
    }
  }, [limit, locationFilter, search, session?.access_token, skillFilter, sortBy]);

  useEffect(() => {
    void loadFreelancers();
  }, [loadFreelancers]);

  return (
    <section aria-label="Discover Freelancers" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Discover Freelancers</h2>
          <p className="text-[11px] text-slate-500 dark:text-[#A5A5A5]">
            Verified creators ready for project collaboration.
          </p>
        </div>
        <Link
          to="/app/explore?tab=freelancers"
          className="inline-flex items-center gap-1 text-xs font-semibold text-[#B85CFF] hover:underline"
        >
          Explore All Freelancers <ArrowRight className="h-3 w-3" />
        </Link>
      </div>

      {showFilters && (
        <div className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-3 sm:grid-cols-4 dark:border-[#242424] dark:bg-[#101010]">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, @username, or skill..."
              aria-label="Search freelancers"
              className="w-full rounded-full border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs dark:border-[#242424] dark:bg-[#151515] dark:text-white"
            />
          </div>
          <input
            type="text"
            value={skillFilter}
            onChange={(e) => setSkillFilter(e.target.value)}
            placeholder="Filter skill..."
            aria-label="Filter by skill"
            className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-[#242424] dark:bg-[#151515] dark:text-white"
          />
          <div className="flex gap-1.5">
            <input
              type="text"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              placeholder="Location..."
              aria-label="Filter by location"
              className="min-w-0 flex-1 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-[#242424] dark:bg-[#151515] dark:text-white"
            />
            <select
              aria-label="Sort freelancers"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'completion' | 'name')}
              className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
            >
              <option value="completion">Best Match</option>
              <option value="name">A–Z</option>
            </select>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-8 text-xs text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading freelancers...
        </div>
      ) : freelancers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010] dark:text-[#A5A5A5]">
          No freelancers match your current filters.
        </div>
      ) : (
        <div className={compact ? 'flex gap-3 overflow-x-auto pb-1' : 'grid gap-3 sm:grid-cols-2'}>
          {freelancers.map((f) => {
            const initials =
              (f.full_name || f.username || 'F')
                .split(/\s+/)
                .slice(0, 2)
                .map((w) => w[0]?.toUpperCase() || '')
                .join('') || 'FR';
            const firstPort = f.portfolio_preview?.[0];

            return (
              <article
                key={f.id}
                className={`${
                  compact ? 'w-72 shrink-0' : ''
                } flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-[#B85CFF]/60 hover:shadow-[0_0_20px_rgba(184,92,255,0.14)] dark:border-[#242424] dark:bg-[#101010]`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-3">
                      <div className="tb-story-ring shrink-0 rounded-full p-[2px]">
                        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#151515] text-xs font-bold text-white">
                          {initials}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                          {f.full_name || `@${f.username}`}
                        </h3>
                        <p className="truncate font-mono text-[11px] text-[#00C8F5]">@{f.username}</p>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full bg-[#B85CFF]/15 px-2 py-0.5 text-[10px] font-semibold text-[#B85CFF]">
                      {f.profile_completion}%
                    </span>
                  </div>

                  {f.primary_skill && (
                    <div className="mt-2.5 inline-flex items-center gap-1 rounded-full bg-[#B85CFF]/15 px-2.5 py-0.5 text-[10px] font-bold text-[#B85CFF]">
                      <Sparkles className="h-3 w-3" />
                      {f.primary_skill}
                    </div>
                  )}

                  {f.bio && (
                    <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-[#A5A5A5]">
                      {f.bio}
                    </p>
                  )}

                  {f.location && (
                    <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-[#A5A5A5]">
                      <MapPin className="h-3 w-3 text-[#00C8F5]" />
                      {f.location}
                    </p>
                  )}

                  {f.skills.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1">
                      {f.skills.slice(0, 4).map((sk) => (
                        <span
                          key={sk}
                          className="rounded-full border border-[#242424] bg-[#151515] px-2 py-0.5 text-[10px] text-[#A5A5A5]"
                        >
                          {sk}
                        </span>
                      ))}
                    </div>
                  )}

                  {firstPort && (
                    <div className="mt-3 rounded-xl border border-[#242424] bg-[#151515] p-2.5 text-[11px]">
                      <span className="inline-flex items-center gap-1 font-semibold text-[#EC45F5]">
                        <Layers className="h-3 w-3" /> Portfolio: {firstPort.title}
                      </span>
                      <p className="mt-0.5 line-clamp-1 text-[#A5A5A5]">{firstPort.description}</p>
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-[#242424]">
                  <Link
                    to={`/app/freelancers/${f.username}`}
                    className="flex-1 rounded-full border border-[#242424] bg-[#151515] px-3 py-1.5 text-center text-xs font-semibold text-white transition hover:border-[#B85CFF]"
                  >
                    View Profile
                  </Link>
                  <Link
                    to={`/app/messages?with=${encodeURIComponent(f.username)}`}
                    className="inline-flex items-center justify-center gap-1 rounded-full border border-[#00C8F5]/50 bg-[#00C8F5]/12 px-3 py-1.5 text-xs font-semibold text-[#00C8F5] transition hover:bg-[#00C8F5]/20"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    Message
                  </Link>
                  {role === 'client' && (
                    <Link
                      to={`/app/freelancers/${f.username}?action=invite`}
                      className="inline-flex items-center justify-center gap-1 rounded-full bg-[#EC45F5] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:opacity-90"
                    >
                      Connect
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
