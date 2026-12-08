import { useCallback, useEffect, useState } from 'react';
import { Compass, Loader2, Search, X } from 'lucide-react';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import { exploreFreelancerProjects, respondToInvitation } from '../services/api';
import type { ExploreProjectItem } from '../types/portal';
import {
  formatBudgetRange,
  formatDateShort,
  getInvitationStatusBadge,
  getProjectStatusBadge,
  getVisibilityBadge,
} from '../utils/format';
import { PROJECT_CATEGORIES } from '../utils/validation';

export function FreelancerExploreProjectsPage() {
  const { session } = useAuth();
  const [projects, setProjects] = useState<ExploreProjectItem[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ExploreProjectItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    setError(null);
    try {
      const data = await exploreFreelancerProjects(session.access_token, { search, category });
      setProjects(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to browse projects.');
    } finally {
      setLoading(false);
    }
  }, [category, search, session?.access_token]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const handleRespond = async (projectId: string, status: 'accepted' | 'declined') => {
    if (!session?.access_token) return;
    setBusyId(projectId);
    setError(null);
    try {
      await respondToInvitation(session.access_token, projectId, status);
      await loadProjects();
      setSelected((prev) => (prev && prev.id === projectId ? { ...prev, invitation_status: status } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update invitation status.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <PortalLayout
      portalRole="freelancer"
      title="Explore Projects"
      subtitle="Browse public discovery projects and invitations you are authorized to access under RLS."
    >
      {/* Search & Category Filter */}
      <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by project title or description..."
            className="w-full rounded-xl border border-sky-200 bg-sky-50/30 py-2 pl-9 pr-3 text-xs text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
          />
        </div>
        <select
          aria-label="Filter by category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
        >
          <option value="all">All Categories</option>
          {PROJECT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </section>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-sky-200/80 bg-white py-14 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0F1E36]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading authorized projects...
        </div>
      ) : projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-sky-200 bg-white p-10 text-center dark:border-slate-700 dark:bg-[#0F1E36]">
          <Compass className="mx-auto h-8 w-8 text-blue-600 dark:text-sky-400" />
          <p className="mt-3 text-sm font-semibold text-[#0B1F3A] dark:text-white">No authorized projects available</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Private projects stay hidden unless a client invites you or marks a project as public.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {projects.map((proj) => (
            <article
              key={proj.id}
              className="flex flex-col justify-between rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]"
            >
              <div>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="text-base font-bold text-[#0B1F3A] dark:text-white">{proj.project_title}</h2>
                  <div className="flex flex-wrap gap-1.5">
                    <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold capitalize ${getVisibilityBadge(proj.visibility)}`}>
                      {proj.visibility}
                    </span>
                    <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold capitalize ${getProjectStatusBadge(proj.status)}`}>
                      {proj.status.replace('_', ' ')}
                    </span>
                    {proj.invitation_status && (
                      <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold capitalize ${getInvitationStatusBadge(proj.invitation_status)}`}>
                        {proj.invitation_status}
                      </span>
                    )}
                  </div>
                </div>

                <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {proj.description}
                </p>

                <dl className="mt-4 grid grid-cols-2 gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <div>
                    <dt>Category</dt>
                    <dd className="font-medium text-[#0B1F3A] dark:text-slate-200">{proj.category}</dd>
                  </div>
                  <div>
                    <dt>Budget</dt>
                    <dd className="font-medium text-[#0B1F3A] dark:text-slate-200">
                      {formatBudgetRange(proj.budget_min, proj.budget_max, proj.currency)}
                    </dd>
                  </div>
                  <div>
                    <dt>Deadline</dt>
                    <dd className="font-medium text-[#0B1F3A] dark:text-slate-200">{formatDateShort(proj.deadline)}</dd>
                  </div>
                  <div>
                    <dt>Posted</dt>
                    <dd className="font-medium text-[#0B1F3A] dark:text-slate-200">{formatDateShort(proj.created_at)}</dd>
                  </div>
                </dl>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setSelected(proj)}
                  className="rounded-lg bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F294A] hover:bg-sky-100 dark:bg-slate-800 dark:text-sky-200"
                >
                  View Details
                </button>

                {proj.invitation_status === 'invited' && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busyId === proj.id}
                      onClick={() => void handleRespond(proj.id, 'accepted')}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      Accept Invite
                    </button>
                    <button
                      type="button"
                      disabled={busyId === proj.id}
                      onClick={() => void handleRespond(proj.id, 'declined')}
                      className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900/60 dark:text-rose-300"
                    >
                      Decline
                    </button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Details Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-sky-200 bg-white p-6 shadow-xl dark:border-slate-700 dark:bg-[#0F1E36]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-semibold capitalize ${getVisibilityBadge(selected.visibility)}`}>
                  {selected.visibility} project
                </span>
                <h2 className="mt-2 text-lg font-bold text-[#0B1F3A] dark:text-white">{selected.project_title}</h2>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close project details"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 whitespace-pre-line text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {selected.description}
            </p>

            <dl className="mt-5 grid grid-cols-2 gap-3 rounded-2xl border border-slate-100 bg-sky-50/40 p-4 text-xs dark:border-slate-800 dark:bg-slate-900/50">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Category</dt>
                <dd className="mt-0.5 font-semibold text-[#0B1F3A] dark:text-white">{selected.category}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Budget</dt>
                <dd className="mt-0.5 font-semibold text-[#0B1F3A] dark:text-white">
                  {formatBudgetRange(selected.budget_min, selected.budget_max, selected.currency)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Target Deadline</dt>
                <dd className="mt-0.5 font-semibold text-[#0B1F3A] dark:text-white">
                  {formatDateShort(selected.deadline)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Workflow Access</dt>
                <dd className="mt-0.5 font-semibold capitalize text-[#0B1F3A] dark:text-white">
                  {selected.invitation_status || 'Client invitation required to join'}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      )}
    </PortalLayout>
  );
}
