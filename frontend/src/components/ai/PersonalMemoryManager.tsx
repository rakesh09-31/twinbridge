import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Archive,
  Brain,
  Check,
  Code2,
  Edit3,
  FileUp,
  Globe,
  HelpCircle,
  History,
  Link2,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  analyzePersonalReference,
  analyzePersonalZipOrDoc,
  createPersonalCloneMemory,
  deletePersonalCloneMemory,
  fetchPersonalCloneOverview,
  patchPersonalCloneMemory,
  resolvePersonalMemoryConflict,
  updatePersonalCloneProfile,
} from '../../services/api';
import type {
  PersonalCloneOverviewResponse,
  PersonalMemoryCategoryKey,
  ReferenceAnalysisResponse,
  UnifiedPersonalMemory,
} from '../../types/personalClone';

interface PersonalMemoryManagerProps {
  accessToken: string;
  refreshKey?: number;
  onMemoryChanged?: () => void;
}

type StatusFilter = 'all' | 'confirmed' | 'unconfirmed' | 'conflicts' | 'archived';

const SCOPE_LABELS: Record<string, string> = {
  permanent_personal: 'Permanent Personal',
  project_design: 'Project Design Choice',
  temporary_project: 'Temporary Project Req',
  general_habit: 'General Habit',
};

export function PersonalMemoryManager({
  accessToken,
  refreshKey = 0,
  onMemoryChanged,
}: PersonalMemoryManagerProps) {
  const [data, setData] = useState<PersonalCloneOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Profile editor state
  const [aiName, setAiName] = useState('');
  const [responseLength, setResponseLength] = useState<'concise' | 'balanced' | 'detailed'>('balanced');
  const [tone, setTone] = useState<'professional' | 'balanced' | 'casual'>('balanced');
  const [language, setLanguage] = useState('English');
  const [workingHours, setWorkingHours] = useState('');
  const [communicationStyle, setCommunicationStyle] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Add memory form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newCategory, setNewCategory] = useState<PersonalMemoryCategoryKey>('personal_preferences');
  const [newContent, setNewContent] = useState('');
  const [newPrivacy, setNewPrivacy] = useState<'private' | 'project_shareable'>('private');
  const [newScope, setNewScope] = useState<'permanent_personal' | 'project_design' | 'temporary_project' | 'general_habit'>('permanent_personal');
  const [addingMemory, setAddingMemory] = useState(false);

  // Reference / GitHub / URL / ZIP Analyzer
  const [showAnalyzer, setShowAnalyzer] = useState(false);
  const [refKind, setRefKind] = useState<'website_url' | 'github_repo' | 'project_description'>('website_url');
  const [refUrl, setRefUrl] = useState('');
  const [refNotes, setRefNotes] = useState('');
  const [refAuthorized, setRefAuthorized] = useState(false);
  const [analyzingRef, setAnalyzingRef] = useState(false);
  const [refResult, setRefResult] = useState<ReferenceAnalysisResponse | null>(null);

  // Filtering, search & inline editing
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [scopeFilter, setScopeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [busyMemoryId, setBusyMemoryId] = useState<string | null>(null);
  const [showEvents, setShowEvents] = useState(false);

  const loadData = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetchPersonalCloneOverview(accessToken, statusFilter === 'archived');
      setData(res);
      setAiName(res.profile.ai_name || '');
      const len = res.profile.preferred_response_length;
      setResponseLength(len === 'concise' || len === 'detailed' ? len : 'balanced');
      const t = res.profile.preferred_tone;
      setTone(t === 'professional' || t === 'casual' ? t : 'balanced');
      setLanguage(res.profile.preferred_language || 'English');
      setWorkingHours(res.profile.preferred_working_hours || '');
      setCommunicationStyle(res.profile.communication_style || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Personal AI Clone memories.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshKey]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!accessToken || savingProfile) return;
    setSavingProfile(true);
    setError('');
    setNotice('');
    try {
      await updatePersonalCloneProfile(accessToken, {
        ai_name: aiName.trim() || undefined,
        preferred_response_length: responseLength,
        preferred_tone: tone,
        preferred_language: language.trim() || 'English',
        preferred_working_hours: workingHours.trim(),
        communication_style: communicationStyle.trim() || undefined,
      });
      setNotice('Personal AI Twin identity & communication preferences saved.');
      await loadData();
      onMemoryChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save clone profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAddMemory = async (e: FormEvent) => {
    e.preventDefault();
    if (!accessToken || !newContent.trim() || addingMemory) return;
    setAddingMemory(true);
    setError('');
    setNotice('');
    try {
      await createPersonalCloneMemory(accessToken, {
        memory_category: newCategory,
        content: newContent.trim(),
        is_confirmed: true,
        privacy_status: newPrivacy,
        memory_scope: newScope,
      });
      setNewContent('');
      setShowAddForm(false);
      setNotice('Confirmed preference added to your personal AI memory.');
      await loadData();
      onMemoryChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add personal memory.');
    } finally {
      setAddingMemory(false);
    }
  };

  const handleAnalyzeReference = async (e: FormEvent) => {
    e.preventDefault();
    if (!accessToken || analyzingRef) return;
    if (!refAuthorized) {
      setError('Please check the authorization box before inspecting any URL, repository, or project description.');
      return;
    }
    setAnalyzingRef(true);
    setError('');
    setNotice('');
    setRefResult(null);
    try {
      const res = await analyzePersonalReference(accessToken, {
        source_kind: refKind,
        source_url: refKind !== 'project_description' ? refUrl.trim() : undefined,
        source_label: refKind !== 'project_description' ? refUrl.trim() : 'Project Reference Description',
        text_content: refKind === 'project_description' ? refNotes.trim() : undefined,
        authorized_by_owner: true,
      });
      setRefResult(res);
      if (res.accessible) {
        setNotice(`Inspection complete: proposed ${res.proposed_memories.length} observation(s) below for your confirmation.`);
        await loadData();
        onMemoryChanged?.();
      } else {
        setError(res.error || 'Target reference could not be accessed.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reference analysis failed.');
    } finally {
      setAnalyzingRef(false);
    }
  };

  const handleAnalyzeFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !accessToken) return;
    if (!refAuthorized) {
      setError('Please check the authorization box before uploading a source ZIP or project document for inspection.');
      return;
    }
    setAnalyzingRef(true);
    setError('');
    setNotice('');
    setRefResult(null);
    try {
      const res = await analyzePersonalZipOrDoc(accessToken, file, true, refNotes);
      setRefResult(res);
      if (res.accessible) {
        setNotice(`Inspected ${file.name}: proposed ${res.proposed_memories.length} observation(s) for review.`);
        await loadData();
        onMemoryChanged?.();
      } else {
        setError(res.error || `Could not extract readable patterns from ${file.name}.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload analysis failed.');
    } finally {
      setAnalyzingRef(false);
    }
  };

  const handleConfirm = async (mem: UnifiedPersonalMemory) => {
    if (!accessToken) return;
    setBusyMemoryId(mem.id);
    setError('');
    try {
      await patchPersonalCloneMemory(accessToken, mem.id, { is_confirmed: true });
      await loadData();
      onMemoryChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to confirm memory.');
    } finally {
      setBusyMemoryId(null);
    }
  };

  const handleResolveConflict = async (
    mem: UnifiedPersonalMemory,
    resolution: 'replace_old' | 'project_only' | 'keep_old',
  ) => {
    if (!accessToken) return;
    setBusyMemoryId(mem.id);
    setError('');
    try {
      await resolvePersonalMemoryConflict(accessToken, mem.id, resolution);
      setNotice(`Conflict resolved (${resolution.replace('_', ' ')}).`);
      await loadData();
      onMemoryChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resolve preference conflict.');
    } finally {
      setBusyMemoryId(null);
    }
  };

  const handleTogglePrivacy = async (mem: UnifiedPersonalMemory) => {
    if (!accessToken) return;
    const nextPrivacy = mem.privacy_status === 'project_shareable' ? 'private' : 'project_shareable';
    setBusyMemoryId(mem.id);
    setError('');
    try {
      await patchPersonalCloneMemory(accessToken, mem.id, { privacy_status: nextPrivacy });
      await loadData();
      onMemoryChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update memory privacy.');
    } finally {
      setBusyMemoryId(null);
    }
  };

  const handleArchiveOrReject = async (mem: UnifiedPersonalMemory, mode: 'archive' | 'reject') => {
    if (!accessToken) return;
    setBusyMemoryId(mem.id);
    setError('');
    try {
      await patchPersonalCloneMemory(
        accessToken,
        mem.id,
        mode === 'archive' ? { archive: true } : { reject: true },
      );
      await loadData();
      onMemoryChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Unable to ${mode} memory.`);
    } finally {
      setBusyMemoryId(null);
    }
  };

  const handleSaveEdit = async (mem: UnifiedPersonalMemory) => {
    if (!accessToken || !editingText.trim()) return;
    setBusyMemoryId(mem.id);
    setError('');
    try {
      await patchPersonalCloneMemory(accessToken, mem.id, {
        content: editingText.trim(),
        is_confirmed: true,
      });
      setEditingId(null);
      setEditingText('');
      await loadData();
      onMemoryChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to correct memory.');
    } finally {
      setBusyMemoryId(null);
    }
  };

  const handleDelete = async (mem: UnifiedPersonalMemory) => {
    if (!accessToken) return;
    setBusyMemoryId(mem.id);
    setError('');
    try {
      await deletePersonalCloneMemory(accessToken, mem.id);
      await loadData();
      onMemoryChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete memory.');
    } finally {
      setBusyMemoryId(null);
    }
  };

  const filteredMemories = useMemo(() => {
    const list = data?.memories || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((m) => {
      if (categoryFilter !== 'all' && m.memory_category !== categoryFilter) return false;
      if (scopeFilter !== 'all' && m.memory_scope !== scopeFilter) return false;
      if (statusFilter === 'confirmed' && !m.is_confirmed) return false;
      if (statusFilter === 'unconfirmed' && (m.is_confirmed || m.memory_status === 'archived')) return false;
      if (statusFilter === 'conflicts' && !m.conflict_with_memory_id) return false;
      if (statusFilter === 'archived' && m.memory_status !== 'archived' && m.memory_status !== 'rejected') return false;
      if (
        q &&
        !m.memory_content.toLowerCase().includes(q) &&
        !(m.title || '').toLowerCase().includes(q) &&
        !(m.evidence || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [categoryFilter, data?.memories, scopeFilter, searchQuery, statusFilter]);

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading Personal AI Twin memory…
      </div>
    );
  }

  const isFreelancer = data?.owner_role === 'freelancer';
  const pendingQuestions = data?.discovery.pending_questions || [];

  return (
    <div className="space-y-4">
      {error && (
        <div className="flex items-center justify-between rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-200">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} aria-label="Dismiss error">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-700 dark:text-emerald-200">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="Dismiss notice">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* AI Twin Identity, Learning Status & Pending Investigation Summary */}
      <form
        onSubmit={handleSaveProfile}
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#B85CFF] to-[#00C8F5] text-white">
              <Brain className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Independent Personal AI Twin ({isFreelancer ? 'Freelancer Account' : 'Client Account'})
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Status: <strong className="uppercase">{data?.discovery.status || 'active'}</strong> · Investigation {data?.discovery.progress_percent ?? 0}% · Confirmed {data?.confirmed.length || 0} · Project-derived {data?.project_derived?.length || 0}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowAnalyzer((v) => !v);
                setRefKind(isFreelancer ? 'github_repo' : 'website_url');
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-[#00C8F5]/50 bg-[#00C8F5]/10 px-3 py-1 text-[11px] font-semibold text-[#0086A8] dark:text-[#00C8F5]"
            >
              {isFreelancer ? <Code2 className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
              {isFreelancer ? 'Analyze Repo / ZIP / Site' : 'Analyze Past Website / Docs'}
            </button>
            <button
              type="button"
              onClick={() => void loadData()}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-[#B85CFF] dark:border-slate-700 dark:text-slate-300"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        {/* Last Activity & Pending Investigation Questions */}
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5 text-[11px] dark:border-slate-800 dark:bg-slate-950/60">
            <span className="font-bold text-slate-700 dark:text-slate-200">Last Learning Activity: </span>
            {data?.last_learning_activity ? (
              <span className="text-slate-600 dark:text-slate-300">
                [{data.last_learning_activity.source_type}] {data.last_learning_activity.evidence.slice(0, 110)}
              </span>
            ) : (
              <span className="text-slate-400">No learning signals recorded yet.</span>
            )}
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5 text-[11px] dark:border-slate-800 dark:bg-slate-950/60">
            <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-200">
              <HelpCircle className="h-3 w-3 text-[#B85CFF]" />
              Next Investigation Priority ({pendingQuestions.length}):
            </span>{' '}
            <span className="text-slate-600 dark:text-slate-300">
              {pendingQuestions[0]?.question || 'Core investigation areas covered!'}
            </span>
          </div>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              AI Twin Name
            </label>
            <input
              type="text"
              value={aiName}
              onChange={(e) => setAiName(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-[#B85CFF] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Response Length
            </label>
            <select
              value={responseLength}
              onChange={(e) => setResponseLength(e.target.value as 'concise' | 'balanced' | 'detailed')}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-[#B85CFF] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              <option value="concise">Concise</option>
              <option value="balanced">Balanced</option>
              <option value="detailed">Detailed</option>
            </select>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Communication Tone
            </label>
            <select
              value={tone}
              onChange={(e) => setTone(e.target.value as 'professional' | 'balanced' | 'casual')}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-[#B85CFF] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              <option value="professional">Professional / Formal</option>
              <option value="balanced">Balanced / Direct</option>
              <option value="casual">Casual / Conversational</option>
            </select>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Preferred Language
            </label>
            <input
              type="text"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-[#B85CFF] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Preferred Working Hours
            </label>
            <input
              type="text"
              value={workingHours}
              onChange={(e) => setWorkingHours(e.target.value)}
              placeholder="e.g., 10 AM - 7 PM IST"
              className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-[#B85CFF] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={savingProfile}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#B85CFF] to-[#00C8F5] px-4 py-1.5 text-xs font-semibold text-white transition hover:opacity-95 disabled:opacity-50"
            >
              {savingProfile ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Save Clone Style
            </button>
          </div>
        </div>
      </form>

      {/* Authorized Previous-Project & Reference Analyzer */}
      {showAnalyzer && (
        <div className="space-y-3 rounded-2xl border border-[#00C8F5]/40 bg-white p-4 shadow-sm dark:border-[#00C8F5]/30 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wide text-[#0086A8] dark:text-[#00C8F5]">
                {isFreelancer
                  ? 'Learn from Previous Projects (GitHub Repo, Website URL, or Source ZIP)'
                  : 'Learn from Reference Websites, Past Projects & Design Notes'}
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Requires explicit authorization. Findings are saved as unconfirmed proposals until you confirm them.
              </p>
            </div>
            <button type="button" onClick={() => setShowAnalyzer(false)} className="text-slate-400 hover:text-slate-700">
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleAnalyzeReference} className="space-y-2.5">
            <div className="grid gap-2 sm:grid-cols-3">
              <select
                value={refKind}
                onChange={(e) => setRefKind(e.target.value as 'website_url' | 'github_repo' | 'project_description')}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {isFreelancer && <option value="github_repo">Public GitHub Repository URL</option>}
                <option value="website_url">Website / Reference URL</option>
                <option value="project_description">Project Description / Screenshot Notes</option>
              </select>

              {refKind !== 'project_description' ? (
                <input
                  type="url"
                  value={refUrl}
                  onChange={(e) => setRefUrl(e.target.value)}
                  placeholder={refKind === 'github_repo' ? 'https://github.com/owner/repo' : 'https://example.com'}
                  className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              ) : (
                <input
                  type="text"
                  value={refNotes}
                  onChange={(e) => setRefNotes(e.target.value)}
                  placeholder="Describe design layout, colours, likes/dislikes, or engineering architecture…"
                  className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={refAuthorized}
                  onChange={(e) => setRefAuthorized(e.target.checked)}
                  className="rounded border-slate-300"
                />
                I authorize my AI Twin to inspect this accessible source &amp; propose preferences for my confirmation
              </label>

              <div className="flex items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:border-[#00C8F5] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
                  <FileUp className="h-3.5 w-3.5 text-[#00C8F5]" />
                  <span>{isFreelancer ? 'Upload ZIP / Doc' : 'Upload Doc / HTML'}</span>
                  <input
                    type="file"
                    accept={isFreelancer ? '.zip,.txt,.md,.json,.html' : '.txt,.md,.json,.html,.css,.png,.jpg,.jpeg,.webp'}
                    onChange={(e) => void handleAnalyzeFile(e)}
                    disabled={analyzingRef}
                    className="hidden"
                  />
                </label>

                <button
                  type="submit"
                  disabled={analyzingRef || !refAuthorized || (refKind !== 'project_description' ? !refUrl.trim() : !refNotes.trim())}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#00C8F5] px-3.5 py-1.5 text-[11px] font-semibold text-black disabled:opacity-50"
                >
                  {analyzingRef ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  Inspect Now
                </button>
              </div>
            </div>
          </form>

          {refResult && refResult.accessible && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-[11px] text-slate-700 dark:text-slate-200">
              <p className="font-bold text-emerald-700 dark:text-emerald-300">
                Proposed {refResult.proposed_memories.length} observation(s) from verified inspection (see list below to Confirm or Reject):
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {refResult.proposed_memories.map((pm) => (
                  <li key={pm.id}>{pm.memory_content}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Personal Memory Store + Owner Controls */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
              <Sparkles className="h-4 w-4 text-[#00C8F5]" />
              Learned &amp; Confirmed Personal Memories ({data?.memories.length || 0})
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Confirm observations, resolve conflicts (permanent vs project-only), edit, archive, reject, or toggle privacy.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowEvents((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-[11px] font-semibold text-slate-600 hover:border-[#00C8F5] dark:border-slate-700 dark:text-slate-300"
            >
              <History className="h-3.5 w-3.5" />
              Provenance ({data?.learning_events.length || 0})
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900"
            >
              <Plus className="h-3.5 w-3.5" /> Add Memory
            </button>
          </div>
        </div>

        {showAddForm && (
          <form
            onSubmit={handleAddMemory}
            className="mt-3 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-950"
          >
            <div className="grid gap-2 sm:grid-cols-3">
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as PersonalMemoryCategoryKey)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                {(data?.categories || []).map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>

              <select
                value={newScope}
                onChange={(e) => setNewScope(e.target.value as typeof newScope)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                <option value="permanent_personal">Permanent Personal Preference</option>
                <option value="project_design">Project-Specific Design Choice</option>
                <option value="temporary_project">Temporary Project Requirement</option>
                {isFreelancer && <option value="general_habit">General Professional Habit</option>}
              </select>

              <select
                value={newPrivacy}
                onChange={(e) => setNewPrivacy(e.target.value as 'private' | 'project_shareable')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                <option value="private">Private (Owner AI Twin Only)</option>
                <option value="project_shareable">Shareable on Authorized Projects</option>
              </select>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="e.g., I prefer clean dark interfaces and FastAPI + React..."
                className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={addingMemory || !newContent.trim()}
                className="rounded-lg bg-[#B85CFF] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                {addingMemory ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        )}

        {/* Search + Filter bar */}
        <div className="mt-3 space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search memories, evidence, or styles…"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 outline-none focus:border-[#B85CFF] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(['all', 'confirmed', 'unconfirmed', 'conflicts', 'archived'] as StatusFilter[]).map((sf) => (
                <button
                  key={sf}
                  type="button"
                  onClick={() => setStatusFilter(sf)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize transition ${
                    statusFilter === sf
                      ? 'bg-[#B85CFF] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {sf === 'unconfirmed' ? `Needs Confirmation (${data?.unconfirmed.length || 0})` : sf}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <select
                value={scopeFilter}
                onChange={(e) => setScopeFilter(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="all">All Memory Scopes</option>
                <option value="permanent_personal">Permanent Personal</option>
                <option value="project_design">Project Design Choice</option>
                <option value="temporary_project">Temporary Project</option>
                {isFreelancer && <option value="general_habit">General Habit</option>}
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="all">All 10 Memory Categories</option>
                {(data?.categories || []).map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Memory Cards */}
        <div className="mt-3 space-y-2">
          {filteredMemories.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
              No memories match this filter yet. Chat with your AI twin, inspect a reference project, or add a preference above.
            </p>
          ) : (
            filteredMemories.map((mem) => {
              const busy = busyMemoryId === mem.id;
              const isEditing = editingId === mem.id;
              const scopeLabel = SCOPE_LABELS[mem.memory_scope || 'permanent_personal'] || 'Permanent Personal';
              return (
                <div
                  key={mem.id}
                  className={`rounded-xl border p-3 text-xs transition ${
                    mem.conflict_with_memory_id
                      ? 'border-amber-400/60 bg-amber-50/40 dark:border-amber-500/40 dark:bg-amber-950/20'
                      : mem.is_confirmed
                        ? 'border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/60'
                        : 'border-sky-300/60 bg-sky-50/40 dark:border-sky-800/60 dark:bg-sky-950/20'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md bg-slate-200/70 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        {mem.memory_category_label}
                      </span>
                      <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                        {scopeLabel}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          mem.memory_status === 'rejected'
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            : mem.memory_status === 'archived'
                              ? 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
                              : mem.is_confirmed
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        }`}
                      >
                        {mem.memory_status === 'rejected'
                          ? 'Rejected'
                          : mem.memory_status === 'archived'
                            ? 'Archived'
                            : mem.is_confirmed
                              ? 'Confirmed'
                              : 'Pending Confirmation'}
                      </span>
                      {mem.conflict_with_memory_id && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="h-3 w-3" /> Conflict Detected
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleTogglePrivacy(mem)}
                        title={
                          mem.is_shareable
                            ? 'Shareable in authorized project workspaces. Click to make Private.'
                            : 'Private to your personal AI Twin. Click to make Shareable.'
                        }
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold ${
                          mem.is_shareable
                            ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                            : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {mem.is_shareable ? <Globe className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
                        {mem.is_shareable ? 'Shareable' : 'Private'}
                      </button>

                      {!mem.is_confirmed && mem.memory_status !== 'archived' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleConfirm(mem)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          <Check className="h-3 w-3" /> Confirm
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setEditingId(isEditing ? null : mem.id);
                          setEditingText(mem.memory_content);
                        }}
                        aria-label="Edit memory"
                        className="rounded-lg border border-slate-200 p-1 text-slate-500 hover:border-[#B85CFF] hover:text-[#B85CFF] dark:border-slate-700 dark:text-slate-400"
                      >
                        <Edit3 className="h-3 w-3" />
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleArchiveOrReject(mem, 'archive')}
                        title="Archive memory"
                        aria-label="Archive memory"
                        className="rounded-lg border border-slate-200 p-1 text-slate-500 hover:border-amber-500 hover:text-amber-500 dark:border-slate-700 dark:text-slate-400"
                      >
                        <Archive className="h-3 w-3" />
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDelete(mem)}
                        aria-label="Delete memory"
                        className="rounded-lg border border-slate-200 p-1 text-slate-500 hover:border-rose-500 hover:text-rose-500 dark:border-slate-700 dark:text-slate-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="mt-2 flex gap-2">
                      <input
                        type="text"
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={busy || !editingText.trim()}
                        onClick={() => void handleSaveEdit(mem)}
                        className="rounded-lg bg-[#B85CFF] px-3 py-1 text-xs font-semibold text-white"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-500 dark:border-slate-700"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <p className="mt-2 font-medium text-slate-900 dark:text-slate-100">
                      {mem.memory_content}
                    </p>
                  )}

                  {mem.requires_conflict_resolution && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-300/60 bg-amber-100/40 p-2 dark:border-amber-800/60 dark:bg-amber-950/40">
                      <span className="mr-1 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                        Should this preference replace your old one or apply only to the current project?
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleResolveConflict(mem, 'replace_old')}
                        className="rounded bg-amber-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-amber-500"
                      >
                        Replace Old Permanently
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleResolveConflict(mem, 'project_only')}
                        className="rounded bg-sky-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-sky-500"
                      >
                        Current Project Only
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleResolveConflict(mem, 'keep_old')}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                      >
                        Keep Old
                      </button>
                    </div>
                  )}

                  <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[10px] text-slate-500 dark:text-slate-400">
                    <span>Source: {mem.source_type || 'chat'}</span>
                    <span>Confidence: {Math.round((mem.confidence || 0.5) * 100)}%</span>
                    <span>Observed: {mem.observation_count || 1}x</span>
                    {mem.evidence && (
                      <span className="max-w-md truncate italic" title={mem.evidence}>
                        “{mem.evidence}”
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Learning Event History */}
        {showEvents && (
          <div className="mt-4 space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <h5 className="text-xs font-bold text-slate-700 dark:text-slate-200">
              Recent Autonomous Learning Events
            </h5>
            {(data?.learning_events || []).length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                No recent learning signals recorded yet.
              </p>
            ) : (
              <div className="max-h-52 space-y-1.5 overflow-y-auto">
                {(data?.learning_events || []).map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] dark:border-slate-800 dark:bg-slate-950"
                  >
                    <div>
                      <span className="font-semibold text-[#B85CFF]">{ev.extracted_category}</span>{' '}
                      <span className="text-slate-500">({ev.source_type})</span>
                      <p className="text-slate-700 dark:text-slate-300">{ev.evidence}</p>
                    </div>
                    <span className="shrink-0 text-[10px] text-slate-400">
                      {Math.round((ev.confidence || 0.7) * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
