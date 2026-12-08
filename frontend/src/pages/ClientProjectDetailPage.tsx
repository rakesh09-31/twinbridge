import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  Loader2,
  MessageSquare,
  Paperclip,
  Plus,
  Save,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import {
  createOrGetProjectConversation,
  createProjectRequirement,
  deleteStorageObject,
  fetchProjectAttachments,
  fetchProjectDetail,
  inviteFreelancerByUsername,
  updateProject,
  uploadPrivateFile,
} from '../services/api';
import type {
  ProjectAttachmentItem,
  ProjectDetailResponse,
  ProjectStatus,
  ProjectVisibility,
  RequirementPriority,
} from '../types/portal';
import {
  formatBudgetRange,
  formatDateShort,
  formatFileSize,
  getInvitationStatusBadge,
  getProjectStatusBadge,
} from '../utils/format';
import { PROJECT_CATEGORIES, validateProjectFields } from '../utils/validation';

export function ClientProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { session } = useAuth();
  const navigate = useNavigate();

  const [detail, setDetail] = useState<ProjectDetailResponse | null>(null);
  const [attachments, setAttachments] = useState<ProjectAttachmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('General');
  const [status, setStatus] = useState<ProjectStatus>('draft');
  const [visibility, setVisibility] = useState<ProjectVisibility>('private');
  const [budgetMin, setBudgetMin] = useState('');
  const [budgetMax, setBudgetMax] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [deadline, setDeadline] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const [inviteUsername, setInviteUsername] = useState('');
  const [inviting, setInviting] = useState(false);
  const [inviteMessage, setInviteMessage] = useState<string | null>(null);

  const [reqTitle, setReqTitle] = useState('');
  const [reqDesc, setReqDesc] = useState('');
  const [reqPriority, setReqPriority] = useState<RequirementPriority>('medium');
  const [addingReq, setAddingReq] = useState(false);

  const [uploadingFile, setUploadingFile] = useState(false);
  const [openingChat, setOpeningChat] = useState(false);

  const handleOpenProjectChat = async () => {
    if (!session?.access_token || !projectId || openingChat) return;
    setOpeningChat(true);
    setError(null);
    try {
      const res = await createOrGetProjectConversation(session.access_token, projectId);
      navigate(`/client/messages/${res.conversation.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open project chat.');
    } finally {
      setOpeningChat(false);
    }
  };

  const loadAll = useCallback(async () => {
    if (!session?.access_token || !projectId) return;
    setLoading(true);
    setError(null);
    try {
      const [projData, attData] = await Promise.all([
        fetchProjectDetail(session.access_token, projectId),
        fetchProjectAttachments(session.access_token, projectId).catch(() => []),
      ]);
      setDetail(projData);
      setAttachments(attData);

      const p = projData.project;
      setTitle(p.project_title);
      setDescription(p.description);
      setCategory(p.category);
      setStatus(p.status);
      setVisibility(p.visibility);
      setBudgetMin(p.budget_min !== null ? String(p.budget_min) : '');
      setBudgetMax(p.budget_max !== null ? String(p.budget_max) : '');
      setCurrency(p.currency || 'USD');
      setDeadline(p.deadline || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project details.');
    } finally {
      setLoading(false);
    }
  }, [projectId, session?.access_token]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveProject = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session?.access_token || !projectId) return;
    setError(null);
    setSaveMessage(null);

    const validationErr = validateProjectFields({ title, description, budgetMin, budgetMax, currency });
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setSaving(true);
    try {
      const updated = await updateProject(session.access_token, projectId, {
        project_title: title.trim(),
        description: description.trim(),
        category,
        status,
        visibility,
        budget_min: budgetMin.trim() ? Number(budgetMin) : null,
        budget_max: budgetMax.trim() ? Number(budgetMax) : null,
        currency: currency.trim().toUpperCase(),
        deadline: deadline.trim() || null,
      });
      setDetail((prev) => (prev ? { ...prev, project: updated } : prev));
      setSaveMessage('Project changes saved successfully.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update project.');
    } finally {
      setSaving(false);
    }
  };

  const handleInvite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session?.access_token || !projectId || !inviteUsername.trim()) return;
    setError(null);
    setInviteMessage(null);
    setInviting(true);
    try {
      const member = await inviteFreelancerByUsername(session.access_token, projectId, inviteUsername);
      setDetail((prev) => (prev ? { ...prev, members: [member, ...prev.members] } : prev));
      setInviteMessage(`Invitation sent to @${member.username || inviteUsername.trim()}.`);
      setInviteUsername('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to invite freelancer.');
    } finally {
      setInviting(false);
    }
  };

  const handleAddRequirement = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session?.access_token || !projectId) return;
    if (reqTitle.trim().length < 2 || !reqDesc.trim()) {
      setError('Requirement title (min 2 chars) and description are required.');
      return;
    }
    setAddingReq(true);
    setError(null);
    try {
      const created = await createProjectRequirement(session.access_token, projectId, {
        requirement_title: reqTitle.trim(),
        requirement_description: reqDesc.trim(),
        priority: reqPriority,
      });
      setDetail((prev) => (prev ? { ...prev, requirements: [...prev.requirements, ...created] } : prev));
      setReqTitle('');
      setReqDesc('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add requirement.');
    } finally {
      setAddingReq(false);
    }
  };

  const handleAttachmentUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !session?.access_token || !projectId) return;
    setUploadingFile(true);
    setError(null);
    try {
      await uploadPrivateFile(session.access_token, 'project-attachments', file, projectId);
      const refreshed = await fetchProjectAttachments(session.access_token, projectId);
      setAttachments(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload attachment.');
    } finally {
      setUploadingFile(false);
    }
  };

  const handleDeleteAttachment = async (attPath: string) => {
    if (!session?.access_token) return;
    setError(null);
    try {
      await deleteStorageObject(session.access_token, 'project-attachments', attPath);
      setAttachments((prev) => prev.filter((a) => a.path !== attPath));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove attachment.');
    }
  };

  return (
    <PortalLayout
      portalRole="client"
      title={detail?.project.project_title || 'Project Workspace'}
      subtitle={
        detail
          ? `Status: ${detail.project.status} • Budget: ${formatBudgetRange(detail.project.budget_min, detail.project.budget_max, detail.project.currency)} • Deadline: ${formatDateShort(detail.project.deadline)}`
          : 'Inspect and manage project details, requirements, freelancer invitations, and attachments.'
      }
      action={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleOpenProjectChat()}
            disabled={openingChat || loading || !detail}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm disabled:opacity-50"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            {openingChat ? 'Opening...' : 'Open Project Chat'}
          </button>
          {projectId && (
            <Link
              to={`/shared/dual-agent/${projectId}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-3.5 py-2 text-xs font-semibold text-violet-800 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-200"
            >
              Dual-Agent Engine
            </Link>
          )}
          {projectId && (
            <Link
              to={`/app/projects/${projectId}/discovery`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-300 bg-cyan-50 px-3.5 py-2 text-xs font-semibold text-cyan-800 hover:bg-cyan-100 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-200"
            >
              Solution Discovery
            </Link>
          )}
          {projectId && (
            <Link
              to={`/app/projects/${projectId}/reports`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
            >
              Reports & Progress
            </Link>
          )}
          <Link
            to="/client/projects"
            className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-[#0F294A] dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Projects
          </Link>
        </div>
      }
    >
      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          {error}
        </div>
      )}

      {saveMessage && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
          {saveMessage}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-sky-200/80 bg-white py-16 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0F1E36]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading project details...
        </div>
      ) : !detail ? (
        <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-[#0F1E36]">
          <p className="text-sm font-semibold text-[#0B1F3A] dark:text-white">Project unavailable</p>
          <button
            type="button"
            onClick={() => navigate('/client/projects')}
            className="mt-4 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white"
          >
            Return to My Projects
          </button>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Edit Form */}
          <form
            onSubmit={(e) => void handleSaveProject(e)}
            className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm lg:col-span-2 dark:border-slate-800 dark:bg-[#0F1E36]"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">Project Details</h2>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${getProjectStatusBadge(detail.project.status)}`}>
                {detail.project.status.replace('_', ' ')}
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-sm text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">Description</label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-sm text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">Status</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as ProjectStatus)}
                  className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                >
                  <option value="draft">Draft</option>
                  <option value="clarifying">Clarifying</option>
                  <option value="in_review">In Review</option>
                  <option value="active">Active</option>
                  <option value="completed">Completed</option>
                  <option value="archived">Archived</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">Visibility</label>
                <select
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as ProjectVisibility)}
                  className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                >
                  <option value="private">Private</option>
                  <option value="invited">Invited</option>
                  <option value="public">Public</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                >
                  {PROJECT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                  {!PROJECT_CATEGORIES.includes(category as (typeof PROJECT_CATEGORIES)[number]) && (
                    <option value={category}>{category}</option>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">Deadline</label>
                <input
                  type="date"
                  value={deadline}
                  onChange={(e) => setDeadline(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">Min Budget</label>
                <input
                  type="number"
                  min="0"
                  value={budgetMin}
                  onChange={(e) => setBudgetMin(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">Max Budget</label>
                <input
                  type="number"
                  min="0"
                  value={budgetMax}
                  onChange={(e) => setBudgetMax(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </form>

          {/* Invite Freelancer + Attachments */}
          <div className="space-y-6">
            <section className="space-y-3 rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-violet-600 dark:text-violet-300" />
                <h2 className="text-sm font-semibold text-[#0B1F3A] dark:text-white">Invite Freelancer</h2>
              </div>

              {inviteMessage && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                  {inviteMessage}
                </div>
              )}

              <form onSubmit={(e) => void handleInvite(e)} className="flex gap-2">
                <input
                  type="text"
                  value={inviteUsername}
                  onChange={(e) => setInviteUsername(e.target.value.toLowerCase())}
                  placeholder="freelancer_username"
                  className="min-w-0 flex-1 rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
                />
                <button
                  type="submit"
                  disabled={inviting}
                  className="rounded-xl bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
                >
                  {inviting ? '...' : 'Invite'}
                </button>
              </form>

              <div className="space-y-2 pt-2">
                {detail.members.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">No freelancers invited yet.</p>
                ) : (
                  detail.members.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between rounded-xl border border-slate-100 bg-sky-50/30 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/50"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#0B1F3A] dark:text-white">
                          {m.full_name || m.user_id}
                        </p>
                        <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {m.username ? `@${m.username}` : m.member_role}
                        </p>
                      </div>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${getInvitationStatusBadge(m.invitation_status)}`}>
                        {m.invitation_status}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="space-y-3 rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#0B1F3A] dark:text-white">Private Attachments</h2>
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 text-xs font-semibold text-[#0F294A] hover:bg-sky-100 dark:bg-slate-800 dark:text-sky-200">
                  {uploadingFile ? <Loader2 className="h-3 w-3 animate-spin" /> : <Paperclip className="h-3 w-3" />}
                  Upload
                  <input type="file" onChange={(e) => void handleAttachmentUpload(e)} className="hidden" />
                </label>
              </div>

              {attachments.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">No attachments uploaded yet.</p>
              ) : (
                <ul className="space-y-2">
                  {attachments.map((att) => (
                    <li
                      key={att.path}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-sky-50/30 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/50"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[#0B1F3A] dark:text-white">{att.name}</p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">{formatFileSize(att.size)}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {att.signed_url && (
                          <a
                            href={att.signed_url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-blue-600 hover:underline dark:text-sky-300"
                            aria-label={`Open ${att.name}`}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteAttachment(att.path)}
                          className="text-rose-600 dark:text-rose-400"
                          aria-label={`Delete ${att.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Requirements Section */}
          <section className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm lg:col-span-3 dark:border-slate-800 dark:bg-[#0F1E36]">
            <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">Project Requirements</h2>

            <form onSubmit={(e) => void handleAddRequirement(e)} className="grid gap-3 sm:grid-cols-6">
              <input
                type="text"
                value={reqTitle}
                onChange={(e) => setReqTitle(e.target.value)}
                placeholder="New requirement title"
                className="rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none sm:col-span-2 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
              <input
                type="text"
                value={reqDesc}
                onChange={(e) => setReqDesc(e.target.value)}
                placeholder="Describe acceptance criteria"
                className="rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none sm:col-span-2 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
              <select
                value={reqPriority}
                onChange={(e) => setReqPriority(e.target.value as RequirementPriority)}
                className="rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
              <button
                type="submit"
                disabled={addingReq}
                className="inline-flex items-center justify-center gap-1 rounded-xl bg-[#0F294A] px-3 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </form>

            {detail.requirements.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No requirements added yet.</p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {detail.requirements.map((req) => (
                  <div
                    key={req.id}
                    className="rounded-xl border border-slate-100 bg-sky-50/30 p-4 dark:border-slate-800 dark:bg-slate-900/50"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-[#0B1F3A] dark:text-white">{req.requirement_title}</h3>
                      <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                        {req.priority}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">{req.requirement_description}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </PortalLayout>
  );
}
