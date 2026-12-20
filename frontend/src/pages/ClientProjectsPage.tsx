import { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, FolderPlus, Loader2, Search, Trash2, Users } from 'lucide-react';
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

export function ClientProjectsPage() {
  const { session } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'updated' | 'created' | 'deadline'>('updated');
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

  const projectTypes = useMemo(() => {
    const types = new Set<string>(['all']);
    for (const p of projects) {
      if (p.category && p.category.trim()) types.add(p.category.trim());
    }
    return Array.from(types);
  }, [projects]);

  const displayedProjects = useMemo(() => {
    const filtered = projects.filter((p) => {
      if (typeFilter === 'all') return true;
      return (p.category || '').trim().toLowerCase() === typeFilter.toLowerCase();
    });
    return [...filtered].sort((a, b) => {
      if (sortBy === 'deadline') {
        const ad = a.deadline ? new Date(a.deadline).getTime() : Number.POSITIVE_INFINITY;
        const bd = b.deadline ? new Date(b.deadline).getTime() : Number.POSITIVE_INFINITY;
        return ad - bd;
      }
      if (sortBy === 'created') {
        return (b.created_at || '').localeCompare(a.created_at || '');
      }
      return (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || '');
    });
  }, [projects, sortBy, typeFilter]);

  const handleArchive = async (project: Project) => {
    if (!session?.access_token) return;
    setBusyId(project.id);
    setError(null);
    try {
      const updated = await updateProject(session.access_token, project.id, { status: 'archived' });
      setProjects((prev) =>
        prev.map((p) =>
          p.id === updated.id ? { ...updated, assigned_freelancers: p.assigned_freelancers } : p,
        ),
      );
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
      subtitle="Manage all projects you created, track assigned freelancers, and open complete project details."
      action={
        <Link
          to="/client/projects/new"
          className="tb-hero-gradient inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold text-white"
        >
          <FolderPlus className="h-4 w-4" />
          Add Project
        </Link>
      }
    >
      {/* Search, Status, Project Type & Sort */}
      <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#242424] dark:bg-[#101010]">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by project name, type, description, or freelancer..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
          />
        </div>
        <select
          aria-label="Filter by project status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-900 outline-none focus:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
        >
          <option value="all">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="clarifying">Clarifying</option>
          <option value="in_review">In Review</option>
          <option value="active">Active</option>
          <option value="completed">Completed</option>
          <option value="archived">Archived</option>
        </select>
        <select
          aria-label="Filter by project type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-900 outline-none focus:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
        >
          {projectTypes.map((t) => (
            <option key={t} value={t}>
              {t === 'all' ? 'All Project Types' : t}
            </option>
          ))}
        </select>
        <select
          aria-label="Sort projects"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'updated' | 'created' | 'deadline')}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-900 outline-none focus:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
        >
          <option value="updated">Recently Updated</option>
          <option value="created">Newest Created</option>
          <option value="deadline">Deadline Soonest</option>
        </select>
      </section>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-14 text-xs text-slate-500 dark:border-[#242424] dark:bg-[#101010]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading your projects...
        </div>
      ) : displayedProjects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center dark:border-[#242424] dark:bg-[#101010]">
          <p className="text-sm font-semibold text-slate-900 dark:text-white">No matching projects found</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Create a project or adjust your search and filter options.
          </p>
          <Link
            to="/client/projects/new"
            className="tb-hero-gradient mt-4 inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold text-white"
          >
            <FolderPlus className="h-3.5 w-3.5" /> Create Project
          </Link>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {displayedProjects.map((proj) => {
            const assigned = proj.assigned_freelancers || [];
            return (
              <article
                key={proj.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition duration-200 hover:border-[#B85CFF]/60 hover:bg-purple-500/[0.025] hover:shadow-md dark:border-[#242424] dark:bg-[#101010] dark:hover:bg-[#B85CFF]/[0.05]"
              >
                <div>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <Link
                      to={`/client/projects/${proj.id}`}
                      className="text-base font-bold text-slate-900 hover:text-[#B85CFF] hover:underline dark:text-white"
                    >
                      {proj.project_title}
                    </Link>
                    <div className="flex flex-wrap items-center gap-1.5">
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
                      <dt className="font-medium">Project Type</dt>
                      <dd className="text-slate-900 dark:text-slate-200">
                        {proj.category?.trim() || 'Not specified'}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-medium">Budget</dt>
                      <dd className="text-slate-900 dark:text-slate-200">
                        {formatBudgetRange(proj.budget_min, proj.budget_max, proj.currency)}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-medium">Deadline</dt>
                      <dd className="text-slate-900 dark:text-slate-200">{formatDateShort(proj.deadline)}</dd>
                    </div>
                    <div>
                      <dt className="font-medium">Created</dt>
                      <dd className="text-slate-900 dark:text-slate-200">{formatDateShort(proj.created_at)}</dd>
                    </div>
                  </dl>

                  {/* Assigned Freelancers */}
                  <div className="mt-4 border-t border-slate-100 pt-3 dark:border-[#1E1E1E]">
                    <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-zinc-400">
                      <Users className="h-3.5 w-3.5 text-[#00C8F5]" />
                      Assigned Freelancers ({assigned.length})
                    </p>
                    {assigned.length === 0 ? (
                      <p className="text-[11px] text-slate-400 dark:text-zinc-500">
                        No freelancers assigned yet.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {assigned.map((f) => {
                          const displayName = f.full_name || f.username || 'Freelancer';
                          return (
                            <Link
                              key={f.id || f.user_id}
                              to={f.username ? `/app/freelancers/${encodeURIComponent(f.username)}` : `/client/projects/${proj.id}`}
                              className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] transition hover:border-[#B85CFF]/60 dark:border-[#242424] dark:bg-[#151515]"
                            >
                              {f.avatar_url ? (
                                <img
                                  src={f.avatar_url}
                                  alt={displayName}
                                  className="h-6 w-6 rounded-full object-cover"
                                />
                              ) : (
                                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#B85CFF]/20 text-[10px] font-bold text-[#B85CFF]">
                                  {getInitials(displayName)}
                                </span>
                              )}
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-slate-900 dark:text-white">
                                  {displayName}
                                </p>
                                <p className="truncate text-[10px] text-slate-500 dark:text-zinc-400">
                                  {f.primary_skill || f.member_role} · {f.invitation_status}
                                </p>
                              </div>
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5 dark:border-[#1E1E1E]">
                  <Link
                    to={`/client/projects/${proj.id}`}
                    className="rounded-lg bg-[#B85CFF]/15 px-3 py-1.5 text-xs font-semibold text-[#B85CFF] transition hover:bg-[#B85CFF]/25"
                  >
                    Open Project →
                  </Link>
                  <div className="flex items-center gap-2">
                    {proj.status !== 'archived' && (
                      <button
                        type="button"
                        disabled={busyId === proj.id}
                        onClick={() => void handleArchive(proj)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-[#242424] dark:text-slate-300"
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
            );
          })}
        </div>
      )}
    </PortalLayout>
  );
}
