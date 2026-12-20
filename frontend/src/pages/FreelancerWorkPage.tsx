import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { Briefcase, ExternalLink, Loader2, MessageSquare, Paperclip, Search, User } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import {
  createOrGetProjectConversation,
  exploreFreelancerProjects,
  fetchProjectAttachments,
  fetchProjectDetail,
  respondToInvitation,
  uploadPrivateFile,
} from '../services/api';
import type {
  ExploreProjectItem,
  ProjectAttachmentItem,
  ProjectDetailResponse,
} from '../types/portal';
import {
  formatBudgetRange,
  formatDateShort,
  formatFileSize,
  getInvitationStatusBadge,
  getProjectStatusBadge,
} from '../utils/format';

export function FreelancerWorkPage() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ExploreProjectItem[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'updated' | 'deadline'>('updated');
  const [openingChatId, setOpeningChatId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [activeDetail, setActiveDetail] = useState<ProjectDetailResponse | null>(null);
  const [activeAttachments, setActiveAttachments] = useState<ProjectAttachmentItem[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const loadWork = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    setError(null);
    try {
      const rows = await exploreFreelancerProjects(session.access_token, { myWorkOnly: true });
      setProjects(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load assigned work.');
    } finally {
      setLoading(false);
    }
  }, [session?.access_token]);

  useEffect(() => {
    void loadWork();
  }, [loadWork]);

  const projectTypes = useMemo(() => {
    const types = new Set<string>(['all']);
    for (const p of projects) {
      if (p.category && p.category.trim()) types.add(p.category.trim());
    }
    return Array.from(types);
  }, [projects]);

  const displayedProjects = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = projects.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter && p.invitation_status !== statusFilter) {
        return false;
      }
      if (typeFilter !== 'all' && (p.category || '').trim().toLowerCase() !== typeFilter.toLowerCase()) {
        return false;
      }
      if (!needle) return true;
      const clientText = `${p.client_profile?.full_name || ''} ${p.client_profile?.username || ''}`;
      return `${p.project_title} ${p.description} ${p.category} ${clientText}`.toLowerCase().includes(needle);
    });
    return [...filtered].sort((a, b) => {
      if (sortBy === 'deadline') {
        const ad = a.deadline ? new Date(a.deadline).getTime() : Number.POSITIVE_INFINITY;
        const bd = b.deadline ? new Date(b.deadline).getTime() : Number.POSITIVE_INFINITY;
        return ad - bd;
      }
      return (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || '');
    });
  }, [projects, search, sortBy, statusFilter, typeFilter]);

  const openDetail = async (projectId: string) => {
    if (!session?.access_token) return;
    setLoadingDetail(true);
    setError(null);
    try {
      const [det, att] = await Promise.all([
        fetchProjectDetail(session.access_token, projectId),
        fetchProjectAttachments(session.access_token, projectId).catch(() => []),
      ]);
      setActiveDetail(det);
      setActiveAttachments(att);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project workspace.');
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleRespond = async (projectId: string, status: 'accepted' | 'declined') => {
    if (!session?.access_token) return;
    setBusyId(projectId);
    setError(null);
    try {
      await respondToInvitation(session.access_token, projectId, status);
      await loadWork();
      if (status === 'accepted') {
        await openDetail(projectId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to respond to invitation.');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenProjectChat = async (projectId: string) => {
    if (!session?.access_token || openingChatId) return;
    setOpeningChatId(projectId);
    setError(null);
    try {
      const res = await createOrGetProjectConversation(session.access_token, projectId);
      navigate(`/freelancer/messages/${res.conversation.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open project chat.');
    } finally {
      setOpeningChatId(null);
    }
  };

  const handleAttachmentUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !session?.access_token || !activeDetail) return;
    setError(null);
    try {
      await uploadPrivateFile(session.access_token, 'project-attachments', file, activeDetail.project.id);
      const refreshed = await fetchProjectAttachments(session.access_token, activeDetail.project.id);
      setActiveAttachments(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload attachment.');
    }
  };

  return (
    <PortalLayout
      portalRole="freelancer"
      title="My Work"
      subtitle="Accept or decline client invitations and inspect requirements & attachments for your active projects."
    >
      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          {error}
        </div>
      )}

      {!loading && projects.length > 0 && (
        <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#242424] dark:bg-[#101010]">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by project name, type, or client..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
            />
          </div>
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
          >
            <option value="all">All Statuses</option>
            <option value="invited">Awaiting Acceptance</option>
            <option value="accepted">Accepted</option>
            <option value="active">Active</option>
            <option value="in_review">In Review</option>
            <option value="completed">Completed</option>
          </select>
          <select
            aria-label="Filter by project type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
          >
            {projectTypes.map((t) => (
              <option key={t} value={t}>
                {t === 'all' ? 'All Types' : t}
              </option>
            ))}
          </select>
          <select
            aria-label="Sort projects"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'updated' | 'deadline')}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
          >
            <option value="updated">Recently Updated</option>
            <option value="deadline">Deadline Soonest</option>
          </select>
        </section>
      )}

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-sky-200/80 bg-white py-14 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0F1E36]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading your invitations and projects...
        </div>
      ) : projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-sky-200 bg-white p-10 text-center dark:border-slate-700 dark:bg-[#0F1E36]">
          <Briefcase className="mx-auto h-8 w-8 text-blue-600 dark:text-sky-400" />
          <p className="mt-3 text-sm font-semibold text-[#0B1F3A] dark:text-white">No project assignments yet</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Client invitations and accepted engagements will appear here.
          </p>
          <Link
            to="/freelancer/explore"
            className="mt-4 inline-flex items-center rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white"
          >
            Explore Projects
          </Link>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-5">
          <div className="space-y-3 lg:col-span-2">
            {displayedProjects.map((proj) => (
              <div
                key={proj.id}
                className={`rounded-2xl border bg-white p-4 shadow-sm transition duration-200 dark:bg-[#101010] ${
                  activeDetail?.project.id === proj.id
                    ? 'border-[#B85CFF] bg-purple-500/[0.03] ring-2 ring-[#B85CFF]/20 dark:bg-[#B85CFF]/[0.06]'
                    : 'border-slate-200 hover:border-[#B85CFF]/60 hover:bg-purple-500/[0.025] hover:shadow-md dark:border-[#242424] dark:hover:bg-[#B85CFF]/[0.05]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">{proj.project_title}</h2>
                  {proj.invitation_status && (
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${getInvitationStatusBadge(proj.invitation_status)}`}>
                      {proj.invitation_status}
                    </span>
                  )}
                </div>

                {/* Client Identity */}
                {proj.client_profile && (
                  <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-600 dark:text-zinc-300">
                    {proj.client_profile.avatar_url ? (
                      <img
                        src={proj.client_profile.avatar_url}
                        alt={proj.client_profile.full_name || proj.client_profile.username || 'Client'}
                        className="h-5 w-5 rounded-full object-cover"
                      />
                    ) : (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#00C8F5]/20 text-[9px] font-bold text-[#00C8F5]">
                        <User className="h-3 w-3" />
                      </span>
                    )}
                    <span className="truncate font-semibold">
                      {proj.client_profile.full_name || proj.client_profile.username || 'Client'}
                    </span>
                    {proj.client_profile.username && (
                      <span className="truncate text-[#00C8F5]">@{proj.client_profile.username}</span>
                    )}
                  </div>
                )}

                <p className="mt-1.5 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">{proj.description}</p>
                <div className="mt-2 flex flex-wrap gap-2 text-[10px] text-slate-500 dark:text-zinc-400">
                  <span>Type: <strong className="text-slate-700 dark:text-zinc-200">{proj.category?.trim() || 'Not specified'}</strong></span>
                  {proj.member_role && (
                    <span>Role: <strong className="capitalize text-slate-700 dark:text-zinc-200">{proj.member_role}</strong></span>
                  )}
                  {proj.deadline && (
                    <span>Due: <strong className="text-slate-700 dark:text-zinc-200">{formatDateShort(proj.deadline)}</strong></span>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${getProjectStatusBadge(proj.status)}`}>
                    {proj.status.replace('_', ' ')}
                  </span>

                  {proj.invitation_status === 'invited' ? (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === proj.id}
                        onClick={() => void handleRespond(proj.id, 'accepted')}
                        className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        disabled={busyId === proj.id}
                        onClick={() => void handleRespond(proj.id, 'declined')}
                        className="rounded-lg border border-rose-200 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:border-rose-900/60 dark:text-rose-300"
                      >
                        Decline
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void openDetail(proj.id)}
                      className="rounded-lg bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-[#0F294A] hover:bg-sky-100 dark:bg-slate-800 dark:text-sky-200"
                    >
                      Open Brief
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <section className="rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm lg:col-span-3 dark:border-slate-800 dark:bg-[#0F1E36]">
            {loadingDetail ? (
              <div className="flex items-center justify-center py-12 text-xs text-slate-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading project workspace...
              </div>
            ) : !activeDetail ? (
              <p className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                Select an accepted project on the left to inspect its requirements and attachments.
              </p>
            ) : (
              <div className="space-y-5">
                {/* Client Identity Summary */}
                {activeDetail.client_profile && (
                  <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-[#242424] dark:bg-[#151515]">
                    {activeDetail.client_profile.avatar_url ? (
                      <img
                        src={activeDetail.client_profile.avatar_url}
                        alt={activeDetail.client_profile.full_name || 'Client'}
                        className="h-10 w-10 rounded-full object-cover"
                      />
                    ) : (
                      <div className="tb-hero-gradient flex h-10 w-10 items-center justify-center rounded-full text-xs font-bold text-white">
                        {(activeDetail.client_profile.full_name || activeDetail.client_profile.username || 'C').slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        Client: {activeDetail.client_profile.full_name || activeDetail.client_profile.username || 'Client'}
                      </p>
                      <p className="truncate text-[11px] text-[#00C8F5]">
                        {activeDetail.client_profile.username ? `@${activeDetail.client_profile.username}` : ''}
                        {activeDetail.client_profile.location ? ` • ${activeDetail.client_profile.location}` : ''}
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white">
                      {activeDetail.project.project_title}
                    </h2>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {activeDetail.project.category} •{' '}
                      {formatBudgetRange(
                        activeDetail.project.budget_min,
                        activeDetail.project.budget_max,
                        activeDetail.project.currency,
                      )}{' '}
                      • Deadline: {formatDateShort(activeDetail.project.deadline)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Link
                      to={`/shared/dual-agent/${activeDetail.project.id}`}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-3.5 py-2 text-xs font-semibold text-violet-800 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-200"
                    >
                      Dual-Agent Engine
                    </Link>
                    <Link
                      to={`/app/projects/${activeDetail.project.id}/discovery`}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-300 bg-cyan-50 px-3.5 py-2 text-xs font-semibold text-cyan-800 hover:bg-cyan-100 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-200"
                    >
                      Solution Discovery
                    </Link>
                    <Link
                      to={`/app/projects/${activeDetail.project.id}/reports`}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                    >
                      Reports & Progress
                    </Link>
                    <button
                      type="button"
                      disabled={openingChatId === activeDetail.project.id}
                      onClick={() => void handleOpenProjectChat(activeDetail.project.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm disabled:opacity-50"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      {openingChatId === activeDetail.project.id ? 'Opening...' : 'Message Client'}
                    </button>
                  </div>
                </div>
                <p className="mt-3 whitespace-pre-line text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {activeDetail.project.description}
                </p>

                <div className="space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Project Requirements ({activeDetail.requirements.length})
                  </h3>
                  {activeDetail.requirements.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">No requirements listed yet.</p>
                  ) : (
                    activeDetail.requirements.map((req) => (
                      <div
                        key={req.id}
                        className="rounded-xl border border-slate-100 bg-sky-50/30 p-3 dark:border-slate-800 dark:bg-slate-900/50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#0B1F3A] dark:text-white">
                            {req.requirement_title}
                          </span>
                          <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                            {req.priority}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{req.requirement_description}</p>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Project Attachments
                    </h3>
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 text-xs font-semibold text-[#0F294A] hover:bg-sky-100 dark:bg-slate-800 dark:text-sky-200">
                      <Paperclip className="h-3 w-3" /> Upload File
                      <input type="file" onChange={(e) => void handleAttachmentUpload(e)} className="hidden" />
                    </label>
                  </div>

                  {activeAttachments.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">No attachments shared yet.</p>
                  ) : (
                    <ul className="space-y-2">
                      {activeAttachments.map((att) => (
                        <li
                          key={att.path}
                          className="flex items-center justify-between rounded-xl border border-slate-100 bg-sky-50/30 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/50"
                        >
                          <span className="truncate font-medium text-[#0B1F3A] dark:text-white">
                            {att.name} ({formatFileSize(att.size)})
                          </span>
                          {att.signed_url && (
                            <a
                              href={att.signed_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline dark:text-sky-300"
                            >
                              Open <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </PortalLayout>
  );
}
