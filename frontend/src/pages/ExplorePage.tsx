import { useCallback, useEffect, useState } from 'react';
import { Compass, FolderKanban, Layers, Loader2, Search, Sparkles } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { DiscoverClientsSection } from '../components/DiscoverClientsSection';
import { DiscoverFreelancersSection } from '../components/DiscoverFreelancersSection';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import { exploreFreelancerProjects, fetchFreelancerPortfolio, fetchProjects } from '../services/api';
import type { ExploreProjectItem, PortfolioItem, Project } from '../types/portal';
import { formatBudgetRange, formatDateShort } from '../utils/format';

type ExploreTab = 'all' | 'freelancers' | 'projects' | 'portfolios' | 'collaboration';

export function ExplorePage() {
  const { session, role } = useAuth();
  const [searchParams] = useSearchParams();
  const portalRole = role === 'freelancer' ? 'freelancer' : 'client';

  const initialTab = (searchParams.get('tab') as ExploreTab) || 'all';
  const [tab, setTab] = useState<ExploreTab>(
    ['all', 'freelancers', 'projects', 'portfolios', 'collaboration'].includes(initialTab) ? initialTab : 'all',
  );
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [projects, setProjects] = useState<Array<Project | ExploreProjectItem>>([]);
  const [portfolio, setPortfolio] = useState<PortfolioItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadExplore = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    setError(null);
    try {
      if (portalRole === 'freelancer') {
        const [projRows, portRows] = await Promise.all([
          exploreFreelancerProjects(session.access_token, {}),
          fetchFreelancerPortfolio(session.access_token).catch(() => []),
        ]);
        setProjects(projRows);
        setPortfolio(portRows);
      } else {
        const projRows = await fetchProjects(session.access_token);
        setProjects(projRows);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load discovery feed.');
    } finally {
      setLoading(false);
    }
  }, [portalRole, session?.access_token]);

  useEffect(() => {
    void loadExplore();
  }, [loadExplore]);

  const categories = ['all', ...Array.from(new Set(projects.map((p) => p.category).filter(Boolean)))];
  const q = search.trim().toLowerCase();

  const filteredProjects = projects.filter((p) => {
    if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
    if (tab === 'collaboration' && p.status !== 'active' && p.status !== 'in_review') return false;
    if (!q) return true;
    return (
      p.project_title.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q)
    );
  });

  const filteredPortfolio = portfolio.filter((item) => {
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.skills_used.some((s) => s.toLowerCase().includes(q))
    );
  });

  return (
    <PortalLayout
      portalRole={portalRole}
      title="Explore"
      subtitle={
        portalRole === 'freelancer'
          ? 'Discover clients, review their public project expectations, and connect directly.'
          : 'Discover public projects, collaboration opportunities, and portfolio showcases.'
      }
    >
      <div className="space-y-5">
        {/* Search & Filters */}
        <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-[#242424] dark:bg-[#101010]">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects, skills, or categories..."
              aria-label="Search explore feed"
              className="w-full rounded-full border border-slate-200 bg-slate-50 py-2 pl-10 pr-4 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
            />
          </div>

          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-full border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium dark:border-[#242424] dark:bg-[#151515] dark:text-white"
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c === 'all' ? 'All Categories' : c}
              </option>
            ))}
          </select>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['all', 'All'],
                ['freelancers', portalRole === 'freelancer' ? 'Clients' : 'Freelancers'],
                ['projects', 'Projects'],
                ['portfolios', 'Portfolios'],
                ['collaboration', 'Collaboration'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  tab === key
                    ? 'tb-hero-gradient text-white'
                    : 'border border-[#242424] bg-[#151515] text-[#A5A5A5] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        {error && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-14 text-xs text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading discovery feed...
          </div>
        ) : (
          <div className="space-y-6">
            {(tab === 'all' || tab === 'freelancers') &&
              (portalRole === 'freelancer' ? (
                <DiscoverClientsSection externalSearch={search} externalCategory={categoryFilter} />
              ) : (
                <DiscoverFreelancersSection
                  compact={tab === 'all'}
                  limit={tab === 'freelancers' ? 24 : 8}
                  showFilters={tab === 'freelancers'}
                />
              ))}

            {tab !== 'portfolios' && tab !== 'freelancers' && (
              <section className="space-y-3">
                <h2 className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A] dark:text-white">
                  <FolderKanban className="h-4 w-4 text-sky-600" />
                  Authorized & Public Projects ({filteredProjects.length})
                </h2>

                {filteredProjects.length === 0 ? (
                  <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0F1E36]">
                    No matching projects found.
                  </div>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredProjects.map((p) => (
                      <article
                        key={p.id}
                        className="flex flex-col justify-between rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm transition hover:border-sky-300 dark:border-slate-800 dark:bg-[#0F1E36]"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[10px] font-semibold text-[#0F294A] dark:bg-sky-950 dark:text-sky-300">
                              {p.category}
                            </span>
                            <span className="text-[10px] font-semibold uppercase text-slate-500">
                              {p.status.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <h3 className="mt-2.5 text-sm font-bold text-[#0B1F3A] dark:text-white">{p.project_title}</h3>
                          <p className="mt-1 line-clamp-3 text-xs text-slate-600 dark:text-slate-300">{p.description}</p>
                        </div>

                        <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-[11px] text-slate-500 dark:border-slate-800">
                          <span>{formatBudgetRange(p.budget_min, p.budget_max, p.currency)}</span>
                          <Link
                            to={portalRole === 'client' ? `/client/projects/${p.id}` : '/freelancer/work'}
                            className="font-semibold text-[#0F294A] hover:underline dark:text-sky-300"
                          >
                            View →
                          </Link>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            )}

            {(tab === 'all' || tab === 'portfolios') && (
              <section className="space-y-3">
                <h2 className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A] dark:text-white">
                  <Layers className="h-4 w-4 text-violet-600" />
                  Portfolio Showcases ({filteredPortfolio.length})
                </h2>

                {filteredPortfolio.length === 0 ? (
                  <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0F1E36]">
                    <Compass className="mx-auto mb-2 h-5 w-5 text-slate-400" />
                    {portalRole === 'client'
                      ? 'Invite freelancers by @username on a project to review their collaboration work.'
                      : 'Add portfolio entries in Create or Portfolio to showcase your work here.'}
                  </div>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredPortfolio.map((item) => (
                      <article
                        key={item.id}
                        className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]"
                      >
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-violet-600">
                            <Sparkles className="h-3 w-3" /> Portfolio
                          </span>
                          <span className="text-[10px] text-slate-400">{formatDateShort(item.created_at)}</span>
                        </div>
                        <h3 className="mt-2 text-sm font-bold text-[#0B1F3A] dark:text-white">{item.title}</h3>
                        <p className="mt-1 line-clamp-3 text-xs text-slate-600 dark:text-slate-300">{item.description}</p>
                        {item.skills_used.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1">
                            {item.skills_used.map((s) => (
                              <span key={s} className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium dark:bg-slate-800">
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
          </div>
        )}
      </div>
    </PortalLayout>
  );
}
