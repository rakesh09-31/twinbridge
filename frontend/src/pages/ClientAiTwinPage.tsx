import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Bot,
  Check,
  Edit3,
  Eye,
  EyeOff,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { PersonalMemoryManager } from '../components/ai/PersonalMemoryManager';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import {
  controlClientDiscovery,
  decideDesignSuggestion,
  deleteClientFact,
  fetchClientAiConversation,
  fetchClientAiTwinOverview,
  fetchClientAiTwinProject,
  fetchClientDiscoveryStatus,
  fetchGeneralPersonalConversation,
  respondToApprovalRequest,
  sendClientAiChat,
  streamClientAiChat,
  updateClientFact,
} from '../services/api';
import type {
  ClientAiMessage,
  ClientAiOverviewResponse,
  ClientAiProjectDashboardResponse,
  DiscoveryProgressInfo,
} from '../types/aiTwin';
import type { ClientMemoryFact } from '../types/clientWorkspace';

const SUGGESTED_QUESTIONS = [
  'What are my current project requirements?',
  'Can you summarize what you know about my preferences?',
  'What information is still missing?',
  'Suggest a better design for my project.',
];

export function ClientAiTwinPage() {
  const { projectId: routeProjectId } = useParams<{ projectId?: string }>();
  const navigate = useNavigate();
  const { session } = useAuth();

  const [overview, setOverview] = useState<ClientAiOverviewResponse | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(routeProjectId || '');
  const [dashboard, setDashboard] = useState<ClientAiProjectDashboardResponse | null>(null);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ClientAiMessage[]>([]);
  const [discovery, setDiscovery] = useState<DiscoveryProgressInfo | null>(null);
  const [confirmedFacts, setConfirmedFacts] = useState<ClientMemoryFact[]>([]);
  const [unconfirmedFacts, setUnconfirmedFacts] = useState<ClientMemoryFact[]>([]);
  const [streamMode, setStreamMode] = useState(false);
  const [editingFactId, setEditingFactId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [memoryRefreshKey, setMemoryRefreshKey] = useState(0);

  const loadDiscoveryAndMemories = useCallback(async () => {
    if (!session?.access_token) return;
    const disc = await fetchClientDiscoveryStatus(session.access_token);
    setDiscovery(disc.discovery);
    setConfirmedFacts(disc.confirmed || []);
    setUnconfirmedFacts(disc.unconfirmed || []);
  }, [session?.access_token]);

  const loadOverview = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    try {
      const [ov] = await Promise.all([
        fetchClientAiTwinOverview(session.access_token),
        loadDiscoveryAndMemories(),
      ]);
      setOverview(ov);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Client AI Twin.');
    } finally {
      setLoading(false);
    }
  }, [loadDiscoveryAndMemories, session?.access_token]);

  const loadProjectDashboard = useCallback(async () => {
    if (!session?.access_token) return;
    if (!selectedProjectId) {
      try {
        setDashboard(null);
        const general = await fetchGeneralPersonalConversation(session.access_token);
        setActiveConvId(general.conversation.id);
        setMessages(general.messages || []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load Personal AI Clone chat.');
      }
      return;
    }
    try {
      const projDash = await fetchClientAiTwinProject(session.access_token, selectedProjectId);
      setDashboard(projDash);
      if (projDash.conversations.length > 0) {
        const cid = projDash.conversations[0].id;
        setActiveConvId(cid);
        const convData = await fetchClientAiConversation(session.access_token, cid);
        setMessages(convData.messages);
      } else {
        setActiveConvId(null);
        setMessages([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project AI context.');
    }
  }, [selectedProjectId, session?.access_token]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadProjectDashboard();
  }, [loadProjectDashboard]);

  const handleSend = async (e?: FormEvent, overrideText?: string) => {
    e?.preventDefault();
    const text = (overrideText ?? input).trim();
    if (!text || !session?.access_token || sending) return;
    setSending(true);
    setError(null);
    if (!overrideText) setInput('');
    try {
      if (streamMode) {
        const tempUserId = `stream-u-${Date.now()}`;
        const tempAiId = `stream-a-${Date.now()}`;
        const nowIso = new Date().toISOString();
        setMessages((prev) => [
          ...prev,
          {
            id: tempUserId,
            conversation_id: activeConvId || 'pending',
            sender_role: 'client',
            content: text,
            status: 'completed',
            created_at: nowIso,
          },
          {
            id: tempAiId,
            conversation_id: activeConvId || 'pending',
            sender_role: 'client_ai_twin',
            content: '',
            status: 'completed',
            created_at: nowIso,
          },
        ]);
        const terminal = await streamClientAiChat(
          session.access_token,
          { project_id: selectedProjectId || null, conversation_id: activeConvId, message: text },
          (chunk) => {
            if (!chunk.done && chunk.content) {
              setMessages((prev) =>
                prev.map((m) => (m.id === tempAiId ? { ...m, content: `${m.content}${chunk.content}` } : m)),
              );
            }
          },
        );
        if (terminal?.conversation?.id) setActiveConvId(terminal.conversation.id);
        setMessages((prev) => {
          const withoutTemp = prev.filter((m) => m.id !== tempUserId && m.id !== tempAiId);
          return [
            ...withoutTemp,
            ...(terminal?.user_message ? [terminal.user_message] : []),
            ...(terminal?.ai_message ? [terminal.ai_message] : []),
          ];
        });
        if (terminal && terminal.ai_available === false && terminal.error) {
          setError(terminal.error);
        }
      } else {
        const res = await sendClientAiChat(session.access_token, {
          project_id: selectedProjectId || null,
          conversation_id: activeConvId,
          message: text,
        });
        setActiveConvId(res.conversation.id);
        setMessages((prev) => [
          ...prev,
          ...(res.user_message ? [res.user_message] : []),
          ...(res.ai_message ? [res.ai_message] : []),
        ]);
        if (!res.ai_available && res.error) {
          setError(res.error);
        }
      }
      await loadDiscoveryAndMemories();
      setMemoryRefreshKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message to Client AI Twin.');
    } finally {
      setSending(false);
    }
  };

  const handleDiscoveryAction = async (action: 'start' | 'pause' | 'resume' | 'stop') => {
    if (!session?.access_token) return;
    const res = await controlClientDiscovery(session.access_token, action);
    setDiscovery(res.discovery);
  };

  const handleConfirmFact = async (fact: ClientMemoryFact, confirm: boolean) => {
    if (!session?.access_token) return;
    await updateClientFact(session.access_token, fact.id, {
      is_confirmed: confirm,
      is_shareable_with_freelancer: confirm ? fact.is_shareable_with_freelancer : false,
      status_label: confirm ? 'confirmed' : 'rejected',
    });
    await loadDiscoveryAndMemories();
  };

  const handleToggleShareable = async (fact: ClientMemoryFact) => {
    if (!session?.access_token) return;
    await updateClientFact(session.access_token, fact.id, {
      is_shareable_with_freelancer: !fact.is_shareable_with_freelancer,
    });
    await loadDiscoveryAndMemories();
  };

  const handleSaveEdit = async (factId: string) => {
    if (!session?.access_token || !editingText.trim()) return;
    await updateClientFact(session.access_token, factId, { content: editingText.trim() });
    setEditingFactId(null);
    setEditingText('');
    await loadDiscoveryAndMemories();
  };

  const handleDeleteFact = async (factId: string) => {
    if (!session?.access_token) return;
    await deleteClientFact(session.access_token, factId);
    setConfirmedFacts((prev) => prev.filter((f) => f.id !== factId));
    setUnconfirmedFacts((prev) => prev.filter((f) => f.id !== factId));
  };

  const handleSuggestionDecision = async (id: string, status: 'approved' | 'rejected') => {
    if (!session?.access_token) return;
    await decideDesignSuggestion(session.access_token, id, status);
    await Promise.all([loadProjectDashboard(), loadDiscoveryAndMemories()]);
  };

  const handleApprovalDecision = async (id: string, decision: 'approved' | 'rejected') => {
    if (!session?.access_token) return;
    await respondToApprovalRequest(session.access_token, id, decision);
    await Promise.all([loadProjectDashboard(), loadDiscoveryAndMemories()]);
  };

  const discStatus = discovery?.status || 'active';

  return (
    <PortalLayout
      portalRole="client"
      title="Client AI Twin"
      subtitle="Your dedicated personal AI twin with continuous discovery, learned preferences, and explicit client approvals."
    >
      <div className="space-y-6">
        {/* Status & Project Selector + Discovery Controls */}
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <div className="flex flex-wrap items-center gap-2.5">
            <Bot className="h-5 w-5 text-violet-600" />
            <span className="text-sm font-bold text-[#0B1F3A] dark:text-white">Client AI Twin</span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                overview?.ollama.available ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'
              }`}
            >
              {overview?.ollama.available ? 'AI Available' : 'AI Temporarily Unavailable'}
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                discStatus === 'active'
                  ? 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200'
                  : discStatus === 'paused'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              Discovery: {discStatus}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {discStatus !== 'active' ? (
              <button
                type="button"
                onClick={() => void handleDiscoveryAction(discStatus === 'paused' ? 'resume' : 'start')}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Play className="h-3 w-3" /> {discStatus === 'paused' ? 'Resume Learning' : 'Start Learning'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void handleDiscoveryAction('pause')}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  <Pause className="h-3 w-3" /> Pause
                </button>
                <button
                  type="button"
                  onClick={() => void handleDiscoveryAction('stop')}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
                >
                  <Square className="h-3 w-3" /> Stop Questions
                </button>
              </>
            )}

            <select
              aria-label="Select Project"
              value={selectedProjectId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedProjectId(nextId);
                navigate(nextId ? `/client/ai-twin/${nextId}` : '/client/ai-twin');
              }}
              className="rounded-lg border border-sky-200 bg-sky-50/40 px-3 py-1.5 text-xs text-[#0B1F3A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="">Personal AI Clone (General / All Workspaces)</option>
              {(overview?.projects ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_title}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-200 px-2.5 py-1.5 text-xs font-semibold text-[#0F294A] dark:border-slate-700 dark:text-sky-200"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </section>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
            {error}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-3">
          {/* AI Chat Panel */}
          <section className="flex flex-col rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm lg:col-span-2 dark:border-slate-800 dark:bg-[#0F1E36]">
            <div className="flex flex-wrap gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleSend(undefined, q)}
                  className="rounded-full bg-violet-50 px-3 py-1 text-[11px] font-medium text-violet-700 hover:bg-violet-100 dark:bg-violet-950/50 dark:text-violet-300"
                >
                  {q}
                </button>
              ))}
            </div>

            <div className="my-4 flex-1 space-y-3 overflow-y-auto" style={{ maxHeight: '460px' }}>
              {loading ? (
                <div className="flex items-center gap-2 py-8 text-xs text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading Client AI Twin...
                </div>
              ) : messages.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Say hello or ask your Client AI Twin about project requirements, personal preferences, or design suggestions.
                </p>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-xl p-3 text-xs ${
                      m.sender_role === 'client'
                        ? 'ml-8 bg-[#0F294A] text-white'
                        : 'mr-8 border border-violet-200 bg-violet-50/50 text-slate-800 dark:border-violet-900/50 dark:bg-slate-900 dark:text-slate-100'
                    }`}
                  >
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[10px] opacity-80">
                      <div className="flex items-center gap-2">
                        <span className="font-bold">
                          {m.sender_role === 'client' ? 'You (Client)' : 'Client AI Twin'}
                        </span>
                        {m.sender_role === 'client_ai_twin' && m.metadata?.is_discovery_question && (
                          <span className="rounded-full bg-violet-600/20 px-2 py-0.5 text-[9px] font-semibold text-violet-700 dark:text-violet-300">
                            Personal Discovery Question
                            {m.metadata.discovery_question_category
                              ? ` • ${m.metadata.discovery_question_category.replace(/_/g, ' ')}`
                              : ''}
                          </span>
                        )}
                      </div>
                      <span>{new Date(m.created_at).toLocaleTimeString()}</span>
                    </div>
                    <p className="whitespace-pre-wrap">{m.content}</p>
                    {m.sender_role === 'client_ai_twin' && m.metadata && (
                      <div className="mt-2 space-y-1 border-t border-violet-200/70 pt-2 text-[10px] text-slate-600 dark:border-violet-900/40 dark:text-slate-300">
                        {m.metadata.intent && (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded bg-violet-100 px-1.5 py-0.5 font-semibold text-violet-800 dark:bg-violet-950 dark:text-violet-200">
                              {m.metadata.intent.replace(/_/g, ' ')}
                            </span>
                            {typeof m.metadata.confidence === 'number' && (
                              <span title="Model confidence estimate (not proof of correctness)">
                                Est. confidence: {Math.round(m.metadata.confidence * 100)}%
                              </span>
                            )}
                          </div>
                        )}
                        {m.metadata.missing_information && m.metadata.missing_information.length > 0 && (
                          <p>
                            <span className="font-semibold">Missing info:</span>{' '}
                            {m.metadata.missing_information.join('; ')}
                          </p>
                        )}
                        {m.metadata.requires_client_approval && (
                          <p className="font-semibold text-amber-700 dark:text-amber-300">
                            Requires your approval{m.metadata.approval_reason ? `: ${m.metadata.approval_reason}` : '.'}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <form onSubmit={(e) => void handleSend(e)} className="flex gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setStreamMode((v) => !v)}
                className={`rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition ${
                  streamMode
                    ? 'border-violet-400 bg-violet-50 text-violet-700 dark:border-violet-700 dark:bg-violet-950/60 dark:text-violet-200'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
                title="Toggle live NDJSON response streaming"
              >
                {streamMode ? 'Streaming On' : 'Stream'}
              </button>
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Message Client AI Twin (or type 'Stop' to pause discovery questions)..."
                className="flex-1 rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2 text-xs text-[#0B1F3A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={sending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
              >
                {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Send
              </button>
            </form>
          </section>

          {/* Learned Profile, Knowledge, Suggestions & Approvals Sidebar */}
          <aside className="space-y-4">
            {/* Learning Progress & Learned Preferences Summary */}
            <section className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#0B1F3A] dark:text-white">
                  <Sparkles className="h-3.5 w-3.5 text-violet-600" />
                  Learned Preferences
                </h2>
                {discovery && (
                  <span className="text-[11px] font-bold text-violet-600 dark:text-violet-300">
                    {discovery.progress_percent}%
                  </span>
                )}
              </div>

              {discovery && (
                <div className="mt-2 space-y-1">
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-violet-600 to-cyan-500 transition-all"
                      style={{ width: `${discovery.progress_percent}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    {discovery.completed_categories_count} of {discovery.total_categories} personal knowledge areas discovered
                  </p>
                </div>
              )}

              {/* Unconfirmed Section */}
              <div className="mt-3 space-y-2">
                <p className="text-[10px] font-bold uppercase tracking-wide text-amber-600 dark:text-amber-300">
                  Unconfirmed Observations ({unconfirmedFacts.length})
                </p>
                <div className="max-h-44 space-y-2 overflow-y-auto">
                  {unconfirmedFacts.map((f) => (
                    <div key={f.id} className="rounded-xl border border-amber-200 bg-amber-50/60 p-2.5 text-xs dark:border-amber-900/50 dark:bg-amber-950/20">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <span className="text-[10px] font-semibold uppercase text-amber-700 dark:text-amber-300">
                            {(f.knowledge_category || f.memory_type).replace(/_/g, ' ')}
                          </span>
                          {editingFactId === f.id ? (
                            <div className="mt-1 flex gap-1">
                              <input
                                type="text"
                                value={editingText}
                                onChange={(e) => setEditingText(e.target.value)}
                                className="flex-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                              />
                              <button
                                type="button"
                                onClick={() => void handleSaveEdit(f.id)}
                                className="rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                              >
                                Save
                              </button>
                            </div>
                          ) : (
                            <p className="mt-0.5 text-[11px] text-slate-800 dark:text-slate-100">{f.content}</p>
                          )}
                          {f.evidence && <p className="mt-0.5 text-[10px] text-slate-500">Evidence: {f.evidence}</p>}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            title="Confirm preference"
                            onClick={() => void handleConfirmFact(f, true)}
                            className="rounded bg-emerald-600 p-1 text-white"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Correct preference"
                            onClick={() => {
                              setEditingFactId(f.id);
                              setEditingText(f.content);
                            }}
                            className="rounded bg-slate-200 p-1 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            <Edit3 className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Delete preference"
                            onClick={() => void handleDeleteFact(f.id)}
                            className="rounded bg-rose-600 p-1 text-white"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  {unconfirmedFacts.length === 0 && (
                    <p className="text-[11px] text-slate-500">No pending observations.</p>
                  )}
                </div>
              </div>

              {/* Confirmed Section */}
              <div className="mt-3 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                  Confirmed Profile ({confirmedFacts.length})
                </p>
                <div className="max-h-48 space-y-2 overflow-y-auto">
                  {confirmedFacts.map((f) => (
                    <div key={f.id} className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5 text-xs dark:border-emerald-900/50 dark:bg-emerald-950/20">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <span className="text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">
                            {(f.knowledge_category || f.memory_type).replace(/_/g, ' ')} •{' '}
                            {f.is_shareable_with_freelancer ? 'Shareable' : 'Private'}
                          </span>
                          {editingFactId === f.id ? (
                            <div className="mt-1 flex gap-1">
                              <input
                                type="text"
                                value={editingText}
                                onChange={(e) => setEditingText(e.target.value)}
                                className="flex-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                              />
                              <button
                                type="button"
                                onClick={() => void handleSaveEdit(f.id)}
                                className="rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                              >
                                Save
                              </button>
                            </div>
                          ) : (
                            <p className="mt-0.5 text-[11px] text-slate-800 dark:text-slate-100">{f.content}</p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            title={f.is_shareable_with_freelancer ? 'Make Private' : 'Share with Freelancer AI'}
                            onClick={() => void handleToggleShareable(f)}
                            className="rounded bg-sky-100 p-1 text-sky-700 dark:bg-sky-950 dark:text-sky-300"
                          >
                            {f.is_shareable_with_freelancer ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                          </button>
                          <button
                            type="button"
                            title="Correct preference"
                            onClick={() => {
                              setEditingFactId(f.id);
                              setEditingText(f.content);
                            }}
                            className="rounded bg-slate-200 p-1 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            <Edit3 className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Delete preference"
                            onClick={() => void handleDeleteFact(f.id)}
                            className="rounded bg-rose-600 p-1 text-white"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  {confirmedFacts.length === 0 && (
                    <p className="text-[11px] text-slate-500">No confirmed preferences saved yet.</p>
                  )}
                </div>
              </div>
            </section>

            <section className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
              <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#0B1F3A] dark:text-white">
                <Sparkles className="h-3.5 w-3.5 text-violet-600" />
                Design Suggestions
              </h2>
              <div className="mt-3 space-y-2.5">
                {(dashboard?.suggestions ?? []).map((s) => (
                  <div key={s.id} className="rounded-xl border border-slate-100 p-3 text-xs dark:border-slate-800">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{s.title}</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase dark:bg-slate-800">
                        {s.status}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">{s.recommended_solution}</p>
                    {s.status === 'pending' && (
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          onClick={() => void handleSuggestionDecision(s.id, 'approved')}
                          className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white"
                        >
                          <Check className="h-3 w-3" /> Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSuggestionDecision(s.id, 'rejected')}
                          className="inline-flex items-center gap-1 rounded bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white"
                        >
                          <X className="h-3 w-3" /> Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {(dashboard?.suggestions ?? []).length === 0 && (
                  <p className="text-xs text-slate-500">No design suggestions yet.</p>
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#0B1F3A] dark:text-white">
                Pending Approvals
              </h2>
              <div className="mt-3 space-y-2.5">
                {(dashboard?.approvals ?? []).map((a) => (
                  <div key={a.id} className="rounded-xl border border-slate-100 p-3 text-xs dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold capitalize">{a.approval_type}</span>
                      <span className="text-[10px] font-bold uppercase text-amber-700">{a.status}</span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">{a.summary}</p>
                    {a.status === 'pending' && (
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          onClick={() => void handleApprovalDecision(a.id, 'approved')}
                          className="rounded bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleApprovalDecision(a.id, 'rejected')}
                          className="rounded bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {(dashboard?.approvals ?? []).length === 0 && (
                  <p className="text-xs text-slate-500">No approval requests.</p>
                )}
              </div>
            </section>
          </aside>
        </div>

        <PersonalMemoryManager
          accessToken={session?.access_token || ''}
          refreshKey={memoryRefreshKey}
          onMemoryChanged={() => void loadDiscoveryAndMemories()}
        />
      </div>
    </PortalLayout>
  );
}
