import { useCallback, useEffect, useState } from 'react';
import { Archive, FolderPlus, Loader2, Search, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import { deleteProject, fetchProjects, updateProject } from '../services/api';
import type { Project } from '../types/portal';
import {
  formatBudgetRange,
  formatDateShort,
  getProjectStatusBadge,
  getVisibilityBadge,
} from '../utils/format';

export function ClientProjectsPage() {
  const { session } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchProjects(session.access_token, {
        status: statusFilter,
        search,
      });
      setProjects(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load projects.');
    } finally {
      setLoading(false);
    }
  }, [search, session?.access_token, statusFilter]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const handleArchive = async (project: Project) => {
    if (!session?.access_token) return;
    setBusyId(project.id);
    setError(null);
    try {
      const updated = await updateProject(session.access_token, project.id, { status: 'archived' });
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to archive project.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (project: Project) => {
    if (!session?.access_token) return;
    if (!window.confirm(`Delete project "${project.project_title}"? This removes all associated project records.`)) {
      return;
    }
    setBusyId(project.id);
    setError(null);
    try {
      await deleteProject(session.access_token, project.id);
      setProjects((prev) => prev.filter((p) => p.id !== project.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete project.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <PortalLayout
      portalRole="client"
      title="My Projects"
      subtitle="Manage all projects you created, update status, invite freelancers, or archive drafts."
      action={
        <Link
          to="/client/projects/new"
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white"
        >
          <FolderPlus className="h-4 w-4" />
          Add Project
        </Link>
      }
    >
      {/* Search & Status Filter */}
      <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by title, category, or description..."
            className="w-full rounded-xl border border-sky-200 bg-sky-50/30 py-2 pl-9 pr-3 text-xs text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
          />
        </div>
        <select
          aria-label="Filter by project status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
        >
          <option value="all">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="clarifying">Clarifying</option>
          <option value="in_review">In Review</option>
          <option value="active">Active</option>
          <option value="completed">Completed</option>
          <option value="archived">Archived</option>
        </select>
      </section>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-sky-200/80 bg-white py-14 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0F1E36]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading your projects...
        </div>
      ) : projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-sky-200 bg-white p-10 text-center dark:border-slate-700 dark:bg-[#0F1E36]">
          <p className="text-sm font-semibold text-[#0B1F3A] dark:text-white">No matching projects found</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Create a project or adjust your search/status filters.
          </p>
          <Link
            to="/client/projects/new"
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white"
          >
            <FolderPlus className="h-3.5 w-3.5" /> Create Project
          </Link>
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
                  <Link
                    to={`/client/projects/${proj.id}`}
                    className="text-base font-bold text-[#0B1F3A] hover:text-blue-700 hover:underline dark:text-white dark:hover:text-sky-300"
                  >
                    {proj.project_title}
                  </Link>
                  <div className="flex items-center gap-1.5">
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${getVisibilityBadge(proj.visibility)}`}>
                      {proj.visibility}
                    </span>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${getProjectStatusBadge(proj.status)}`}>
                      {proj.status.replace('_', ' ')}
                    </span>
                  </div>
                </div>

                <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {proj.description}
                </p>

                <dl className="mt-4 grid grid-cols-2 gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <div>
                    <dt className="font-medium">Category</dt>
                    <dd className="text-[#0B1F3A] dark:text-slate-200">{proj.category}</dd>
                  </div>
                  <div>
                    <dt className="font-medium">Budget</dt>
                    <dd className="text-[#0B1F3A] dark:text-slate-200">
                      {formatBudgetRange(proj.budget_min, proj.budget_max, proj.currency)}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-medium">Deadline</dt>
                    <dd className="text-[#0B1F3A] dark:text-slate-200">{formatDateShort(proj.deadline)}</dd>
                  </div>
                  <div>
                    <dt className="font-medium">Created</dt>
                    <dd className="text-[#0B1F3A] dark:text-slate-200">{formatDateShort(proj.created_at)}</dd>
                  </div>
                </dl>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5 dark:border-slate-800">
                <Link
                  to={`/client/projects/${proj.id}`}
                  className="rounded-lg bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F294A] hover:bg-sky-100 dark:bg-slate-800 dark:text-sky-200"
                >
                  Open Details
                </Link>
                <div className="flex items-center gap-2">
                  {proj.status !== 'archived' && (
                    <button
                      type="button"
                      disabled={busyId === proj.id}
                      onClick={() => void handleArchive(proj)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300"
                    >
                      <Archive className="h-3.5 w-3.5" /> Archive
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyId === proj.id}
                    onClick={() => void handleDelete(proj)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </PortalLayout>
  );
}
