import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, Briefcase, Calendar, CheckCircle2, Clock, FolderKanban, Loader2, MessageSquare, Pause, Play, RefreshCw, Sparkles, Square, Trash2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { PersonalMemoryManager } from '../components/ai/PersonalMemoryManager';
import { FreelancerAIChat } from '../components/freelancer-ai/FreelancerAIChat';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import {
  controlFreelancerDiscovery,
  deleteFreelancerAiConversation,
  deleteFreelancerMemory,
  fetchFreelancerAiConversation,
  fetchFreelancerAiOverview,
  fetchFreelancerDiscoveryStatus,
  sendFreelancerAiChat,
  streamFreelancerAiChat,
} from '../services/api';
import type { DiscoveryProgressInfo } from '../types/aiTwin';
import type { FreelancerAiMemoryRecord, FreelancerAiMessage, FreelancerAiOverviewResponse } from '../types/freelancerAi';

const QUICK_ACTIONS = [
  { label: 'Understand a project', prompt: 'Help me understand the scope and goals of my active project.' },
  { label: 'Analyze requirements', prompt: 'Analyze the confirmed requirements and highlight ambiguities.' },
  { label: 'Generate a technical plan', prompt: 'Break down the implementation into clear development phases and tasks.' },
  { label: 'Find missing information', prompt: 'What technical information is still missing from the client?' },
  { label: 'Prepare client questions', prompt: 'Prepare grouped clarification questions for the client.' },
  { label: 'Draft project updates', prompt: 'Help me draft a professional project status update.' },
];

function mergeUniqueFreelancerMessages(list: FreelancerAiMessage[]): FreelancerAiMessage[] {
  const byId = new Map<string, FreelancerAiMessage>();
  for (const item of list) {
    if (item && item.id) byId.set(item.id, item);
  }
  return Array.from(byId.values());
}

export function FreelancerAIAssistantPage() {
  const { session } = useAuth();
  const navigate = useNavigate();

  const [overview, setOverview] = useState<FreelancerAiOverviewResponse | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<FreelancerAiMessage[]>([]);
  const [discovery, setDiscovery] = useState<DiscoveryProgressInfo | null>(null);
  const [learnedMemories, setLearnedMemories] = useState<FreelancerAiMemoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [streamMode, setStreamMode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [memoryRefreshKey, setMemoryRefreshKey] = useState(0);
  const initializedRef = useRef(false);

  const loadDiscovery = useCallback(async () => {
    if (!session?.access_token) return;
    try {
      const disc = await fetchFreelancerDiscoveryStatus(session.access_token);
      setDiscovery(disc.discovery);
      setLearnedMemories(disc.memories || []);
    } catch {
      // keep non-fatal
    }
  }, [session?.access_token]);

  const loadOverview = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    setError(null);
    try {
      const [data] = await Promise.all([
        fetchFreelancerAiOverview(session.access_token),
        loadDiscovery(),
      ]);
      setOverview(data);
      if (!initializedRef.current) {
        initializedRef.current = true;
        if (data.projects.active.length > 0) {
          setSelectedProjectId((prev) => prev || data.projects.active[0].id);
        }
        if (data.recent_conversations.length > 0) {
          const firstId = data.recent_conversations[0].id;
          setActiveConvId((prev) => prev || firstId);
          const convData = await fetchFreelancerAiConversation(session.access_token, firstId);
          setMessages(mergeUniqueFreelancerMessages(convData.messages));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Freelancer AI Assistant.');
    } finally {
      setLoading(false);
    }
  }, [loadDiscovery, session?.access_token]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleContinueConversation = async (convId: string) => {
    if (!session?.access_token) return;
    setActiveConvId(convId);
    const convData = await fetchFreelancerAiConversation(session.access_token, convId);
    setMessages(convData.messages);
  };

  const handleDeleteConversation = async (convId: string) => {
    if (!session?.access_token) return;
    await deleteFreelancerAiConversation(session.access_token, convId);
    if (activeConvId === convId) {
      setActiveConvId(null);
      setMessages([]);
    }
    await loadOverview();
  };

  const handleSend = async (text: string) => {
    if (!session?.access_token || sending) return;
    setSending(true);
    setError(null);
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
            project_id: selectedProjectId || null,
            sender_role: 'freelancer',
            content: text,
            status: 'completed',
            created_at: nowIso,
          },
          {
            id: tempAiId,
            conversation_id: activeConvId || 'pending',
            project_id: selectedProjectId || null,
            sender_role: 'freelancer_ai_assistant',
            content: '',
            status: 'completed',
            created_at: nowIso,
          },
        ]);
        const terminal = await streamFreelancerAiChat(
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
          return mergeUniqueFreelancerMessages([
            ...withoutTemp,
            ...(terminal?.user_message ? [terminal.user_message] : []),
            ...(terminal?.ai_message ? [terminal.ai_message] : []),
          ]);
        });
        if (terminal && terminal.ai_available === false && terminal.error) {
          setError(terminal.error);
        }
      } else {
        const res = await sendFreelancerAiChat(session.access_token, {
          project_id: selectedProjectId || null,
          conversation_id: activeConvId,
          message: text,
        });
        setActiveConvId(res.conversation.id);
        setMessages((prev) =>
          mergeUniqueFreelancerMessages([
            ...prev,
            ...(res.user_message ? [res.user_message] : []),
            ...(res.ai_message ? [res.ai_message] : []),
          ]),
        );
        if (!res.ai_available && res.error) {
          setError(res.error);
        }
      }
      await loadDiscovery();
      setMemoryRefreshKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reach Freelancer AI Assistant.');
    } finally {
      setSending(false);
    }
  };

  const handleDiscoveryAction = async (action: 'start' | 'pause' | 'resume' | 'stop') => {
    if (!session?.access_token) return;
    await controlFreelancerDiscovery(session.access_token, action);
    await loadDiscovery();
  };

  const handleDeleteMemory = async (memoryId: string) => {
    if (!session?.access_token) return;
    await deleteFreelancerMemory(session.access_token, memoryId);
    setLearnedMemories((prev) => prev.filter((m) => m.id !== memoryId));
    setMemoryRefreshKey((k) => k + 1);
  };

  const activeProjects = overview?.projects.active ?? [];
  const modelReady = Boolean(overview?.ai_health.model_available);

  return (
    <PortalLayout
      portalRole="freelancer"
      title="Freelancer AI Assistant"
      subtitle="Your technical partner for project analysis, 7-phase planning, requirement clarity, and status drafts."
    >
      <div className="space-y-6">
        {/* A. Welcome & Model Status */}
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <Bot className="h-5 w-5 text-sky-600" />
              <h2 className="text-base font-bold text-[#0B1F3A] dark:text-white">
                Welcome, {overview?.freelancer.full_name || overview?.freelancer.username || 'Freelancer'}
              </h2>
              {overview?.freelancer.primary_skill && (
                <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-[11px] font-semibold text-sky-800 dark:bg-sky-950 dark:text-sky-200">
                  {overview.freelancer.primary_skill}
                </span>
              )}
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                  modelReady ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'
                }`}
              >
                {modelReady ? 'AI Available' : 'AI Temporarily Unavailable'}
              </span>
            </div>
            {overview?.ai_health.error_message && (
              <p className="text-xs text-amber-700 dark:text-amber-300">{overview.ai_health.error_message}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select Active Project"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="rounded-xl border border-sky-200 bg-sky-50/40 px-3 py-1.5 text-xs text-[#0B1F3A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="">General Assistant (No Project)</option>
              {activeProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title || p.project_title || 'Untitled Project'}
                </option>
              ))}
            </select>
            {selectedProjectId && (
              <button
                type="button"
                onClick={() => navigate(`/freelancer/ai-assistant/${selectedProjectId}`)}
                className="rounded-xl bg-[#0F294A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#163864]"
              >
                Open Project Workspace
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="inline-flex items-center gap-1 rounded-xl border border-sky-200 px-3 py-1.5 text-xs font-semibold text-[#0F294A] dark:border-slate-700 dark:text-sky-200"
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

        {/* B & C. Project Overview & AI Productivity */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Active Projects</span>
              <Briefcase className="h-4 w-4 text-sky-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-[#0B1F3A] dark:text-white">{activeProjects.length}</p>
            <p className="mt-1 text-[11px] text-slate-500">
              {overview?.projects.pending_invitations.length ?? 0} pending invitations · {overview?.projects.completed.length ?? 0} completed
            </p>
          </div>

          <div className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Upcoming Deadlines</span>
              <Calendar className="h-4 w-4 text-amber-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-[#0B1F3A] dark:text-white">
              {overview?.projects.upcoming_deadlines.length ?? 0}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {overview?.projects.requiring_attention.length ?? 0} requiring attention
            </p>
          </div>

          <div className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Projects Analyzed</span>
              <Sparkles className="h-4 w-4 text-violet-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-[#0B1F3A] dark:text-white">
              {overview?.productivity.requirements_analyzed_count ?? 0}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {overview?.productivity.technical_plans_count ?? 0} technical plans prepared
            </p>
          </div>

          <div className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Pending Questions</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-[#0B1F3A] dark:text-white">
              {overview?.productivity.pending_questions_count ?? 0}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">Saved in Freelancer AI memory</p>
          </div>
        </div>

        {/* D. Quick Actions */}
        <section className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <h3 className="text-xs font-bold uppercase tracking-wide text-[#0B1F3A] dark:text-white">Quick Actions</h3>
          <div className="mt-3 flex flex-wrap gap-2">
            {QUICK_ACTIONS.map((qa) => (
              <button
                key={qa.label}
                type="button"
                onClick={() => void handleSend(qa.prompt)}
                disabled={sending}
                className="rounded-xl border border-sky-200 bg-sky-50/50 px-3 py-1.5 text-xs font-semibold text-[#0F294A] hover:bg-sky-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-sky-200"
              >
                {qa.label}
              </button>
            ))}
          </div>
        </section>

        {/* E. Chat & Recent Conversations */}
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <FreelancerAIChat
              messages={messages}
              sending={sending}
              loading={loading}
              onSend={handleSend}
              streamMode={streamMode}
              onToggleStreamMode={() => setStreamMode((v) => !v)}
            />
          </div>

          <aside className="space-y-4">
            <section className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#0B1F3A] dark:text-white">
                  <MessageSquare className="h-3.5 w-3.5 text-sky-600" />
                  Recent AI Conversations
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setActiveConvId(null);
                    setMessages([]);
                  }}
                  className="text-[11px] font-semibold text-sky-700 hover:underline dark:text-sky-300"
                >
                  + New Chat
                </button>
              </div>
              <div className="mt-3 space-y-2">
                {loading ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading...
                  </div>
                ) : (overview?.recent_conversations ?? []).length === 0 ? (
                  <p className="text-xs text-slate-500">No conversations yet.</p>
                ) : (
                  (overview?.recent_conversations ?? []).map((conv) => (
                    <div
                      key={conv.id}
                      className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 text-xs ${
                        activeConvId === conv.id
                          ? 'border-sky-400 bg-sky-50/70 dark:border-sky-700 dark:bg-slate-900'
                          : 'border-slate-100 dark:border-slate-800'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleContinueConversation(conv.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate font-semibold text-[#0B1F3A] dark:text-white">{conv.title}</p>
                        <p className="mt-0.5 flex items-center gap-1 text-[10px] text-slate-500">
                          <Clock className="h-3 w-3" />
                          {new Date(conv.updated_at).toLocaleString()}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteConversation(conv.id)}
                        title="Delete conversation"
                        className="rounded p-1 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#0B1F3A] dark:text-white">
                  <Sparkles className="h-3.5 w-3.5 text-sky-600" />
                  Learned Freelancer Profile
                </h3>
                <span className="text-[10px] font-bold uppercase text-sky-600 dark:text-sky-300">
                  {discovery?.status || 'active'} • {discovery?.progress_percent ?? 0}%
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {(discovery?.status || 'active') !== 'active' ? (
                  <button
                    type="button"
                    onClick={() => void handleDiscoveryAction(discovery?.status === 'paused' ? 'resume' : 'start')}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white"
                  >
                    <Play className="h-2.5 w-2.5" /> Start/Resume Learning
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleDiscoveryAction('pause')}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300 px-2 py-1 text-[10px] font-semibold text-amber-700 dark:border-amber-800 dark:text-amber-300"
                    >
                      <Pause className="h-2.5 w-2.5" /> Pause
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDiscoveryAction('stop')}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-300 px-2 py-1 text-[10px] font-semibold text-rose-700 dark:border-rose-800 dark:text-rose-300"
                    >
                      <Square className="h-2.5 w-2.5" /> Stop
                    </button>
                  </>
                )}
              </div>
              <div className="mt-3 max-h-40 space-y-1.5 overflow-y-auto">
                {learnedMemories.length === 0 ? (
                  <p className="text-[11px] text-slate-500">Chat with your assistant to learn your stack, working habits, and preferences.</p>
                ) : (
                  learnedMemories.slice(0, 8).map((m) => (
                    <div key={m.id} className="flex items-start justify-between gap-2 rounded-xl border border-slate-100 p-2 text-[11px] dark:border-slate-800">
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-[#0B1F3A] dark:text-white">{m.title}</p>
                        <p className="text-slate-600 dark:text-slate-300">{m.content}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteMemory(m.id)}
                        title="Delete memory"
                        className="rounded p-1 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#0B1F3A] dark:text-white">
                <FolderKanban className="h-3.5 w-3.5 text-sky-600" />
                Authorized Projects
              </h3>
              <div className="mt-3 space-y-2">
                {activeProjects.length === 0 ? (
                  <p className="text-xs text-slate-500">Accept a project invitation to unlock project-specific AI analysis.</p>
                ) : (
                  activeProjects.map((p) => (
                    <Link
                      key={p.id}
                      to={`/freelancer/ai-assistant/${p.id}`}
                      className="block rounded-xl border border-slate-100 p-2.5 text-xs hover:border-sky-300 dark:border-slate-800"
                    >
                      <p className="font-semibold text-[#0B1F3A] dark:text-white">
                        {p.title || p.project_title || 'Untitled Project'}
                      </p>
                      <p className="mt-0.5 text-[10px] capitalize text-slate-500">Status: {p.status}</p>
                    </Link>
                  ))
                )}
              </div>
            </section>
          </aside>
        </div>

        <PersonalMemoryManager
          accessToken={session?.access_token || ''}
          refreshKey={memoryRefreshKey}
          onMemoryChanged={() => void loadDiscovery()}
        />
      </div>
    </PortalLayout>
  );
}
