import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Edit3,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  chatWithFreelancerAiAsClient,
  clearFreelancerAiConversationAsClient,
  confirmFreelancerAiProjectBrief,
  fetchFreelancerAiConversationAsClient,
  streamFreelancerAiAsClient,
} from '../../services/api';
import type {
  ConnectedFreelancerItem,
  ProjectDiscoveryState,
  StructuredProjectBrief,
} from '../../types/clientWorkspace';
import { MarkdownMessage } from '../chat/MarkdownMessage';

interface FreelancerAiTabProps {
  freelancer: ConnectedFreelancerItem;
}

interface AiBubble {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  model?: string;
  failed?: boolean;
  promptForRetry?: string;
}

const STARTER_PROMPTS = [
  'What are your main skills?',
  "Explain this freelancer's working approach.",
  'What technologies does this freelancer prefer?',
  'Help me understand the project requirements.',
];

function formatBubbleTime(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function FreelancerAiTab({ freelancer }: FreelancerAiTabProps) {
  const { session, profile } = useAuth();
  const accessToken = session?.access_token || '';

  const [messages, setMessages] = useState<AiBubble[]>([]);
  const [discoveryState, setDiscoveryState] = useState<ProjectDiscoveryState | null>(null);
  const [projectBrief, setProjectBrief] = useState<StructuredProjectBrief | null>(null);
  const [showBriefEditor, setShowBriefEditor] = useState(false);
  const [briefBusiness, setBriefBusiness] = useState('');
  const [briefObjective, setBriefObjective] = useState('');
  const [briefFeaturesText, setBriefFeaturesText] = useState('');
  const [briefPayment, setBriefPayment] = useState('');
  const [briefDesign, setBriefDesign] = useState('');
  const [briefBudget, setBriefBudget] = useState('');
  const [briefDeadline, setBriefDeadline] = useState('');
  const [confirmingBrief, setConfirmingBrief] = useState(false);

  const [loadingHistory, setLoadingHistory] = useState(true);
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState('');
  const [lastPrompt, setLastPrompt] = useState('');

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const syncBriefEditorFields = useCallback((brief: StructuredProjectBrief | null | undefined) => {
    if (!brief) {
      setProjectBrief(null);
      return;
    }
    setProjectBrief(brief);
    setBriefBusiness(brief.business || '');
    setBriefObjective(brief.objective || '');
    setBriefFeaturesText((brief.features || []).join(', '));
    setBriefPayment(brief.payment_requirements || '');
    setBriefDesign(brief.design_preferences || '');
    setBriefBudget(brief.budget || '');
    setBriefDeadline(brief.deadline || '');
  }, []);

  const loadPersistedSession = useCallback(async () => {
    if (!accessToken || !freelancer.project_id || !freelancer.freelancer_id) return;
    setLoadingHistory(true);
    setError('');
    try {
      const res = await fetchFreelancerAiConversationAsClient(
        accessToken,
        freelancer.project_id,
        freelancer.freelancer_id,
      );
      const loadedBubbles: AiBubble[] = (res.messages || []).map((m) => ({
        id: m.id,
        role: m.sender_type === 'freelancer_ai_assistant' ? 'assistant' : 'user',
        content: m.content,
        timestamp: formatBubbleTime(m.created_at),
        model: typeof m.metadata?.model === 'string' ? m.metadata.model : undefined,
      }));
      setMessages(loadedBubbles);
      setDiscoveryState(res.discovery_state || null);
      syncBriefEditorFields(res.project_brief || res.discovery_state?.project_brief || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load saved conversation.');
    } finally {
      setLoadingHistory(false);
    }
  }, [accessToken, freelancer.freelancer_id, freelancer.project_id, syncBriefEditorFields]);

  useEffect(() => {
    void loadPersistedSession();
  }, [loadPersistedSession]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, thinking]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const stopGeneration = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setThinking(false);
  };

  const sendMessage = useCallback(
    async (text: string, isRetry = false) => {
      const clean = text.trim();
      if (!accessToken || !clean || streaming) return;

      const historySnapshot = messages
        .filter((m) => !m.failed && m.content.trim())
        .map((m) => ({ role: m.role, content: m.content }));

      const assistantId = `a-${Date.now()}`;
      const nowLabel = formatBubbleTime();

      if (!isRetry) {
        const userBubble: AiBubble = {
          id: `u-${Date.now()}`,
          role: 'user',
          content: clean,
          timestamp: nowLabel,
        };
        setMessages((prev) => [
          ...prev,
          userBubble,
          { id: assistantId, role: 'assistant', content: '', timestamp: nowLabel, model: 'qwen3:4b' },
        ]);
      } else {
        setMessages((prev) => [
          ...prev.filter((m) => !m.failed),
          { id: assistantId, role: 'assistant', content: '', timestamp: nowLabel, model: 'qwen3:4b' },
        ]);
      }

      setDraft('');
      setError('');
      setLastPrompt(clean);
      setStreaming(true);
      setThinking(true);

      const controller = new AbortController();
      abortRef.current = controller;
      let streamedText = '';

      try {
        await streamFreelancerAiAsClient(
          accessToken,
          {
            project_id: freelancer.project_id,
            freelancer_id: freelancer.freelancer_id,
            message: clean,
            history: historySnapshot,
          },
          (chunk) => {
            if (!chunk.done && chunk.content) {
              setThinking(false);
              streamedText += chunk.content;
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, content: streamedText } : m)),
              );
            } else if (chunk.done) {
              setThinking(false);
              if (chunk.ai_available === false && chunk.error) {
                throw new Error(chunk.error);
              }
              const finalText = chunk.full_text || streamedText;
              streamedText = finalText;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, content: finalText, model: chunk.model || 'qwen3:4b' }
                    : m,
                ),
              );
              if (chunk.discovery_state) {
                setDiscoveryState(chunk.discovery_state);
              }
              const nextBrief = chunk.project_brief || chunk.discovery_state?.project_brief;
              if (nextBrief) {
                syncBriefEditorFields(nextBrief);
              }
            }
          },
          controller.signal,
        );
      } catch (err) {
        const isAbort =
          err instanceof DOMException && err.name === 'AbortError'
            ? true
            : err instanceof Error && err.name === 'AbortError';

        if (isAbort) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    content: streamedText
                      ? `${streamedText}\n\n*(Generation stopped by you.)*`
                      : '*(Generation stopped.)*',
                  }
                : m,
            ),
          );
        } else {
          if (!streamedText) {
            try {
              const fallbackRes = await chatWithFreelancerAiAsClient(accessToken, {
                project_id: freelancer.project_id,
                freelancer_id: freelancer.freelancer_id,
                message: clean,
                history: historySnapshot,
              });
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        content: fallbackRes.reply,
                        model: fallbackRes.model || 'qwen3:4b',
                        failed: false,
                      }
                    : m,
                ),
              );
              if (fallbackRes.discovery_state) {
                setDiscoveryState(fallbackRes.discovery_state);
              }
              const fbBrief = fallbackRes.project_brief || fallbackRes.discovery_state?.project_brief;
              if (fbBrief) syncBriefEditorFields(fbBrief);
              return;
            } catch (fallbackErr) {
              const msg =
                fallbackErr instanceof Error
                  ? fallbackErr.message
                  : err instanceof Error
                    ? err.message
                    : 'Unable to reach Freelancer AI Assistant.';
              setError(msg);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, content: '', failed: true, promptForRetry: clean }
                    : m,
                ),
              );
            }
          } else {
            const msg = err instanceof Error ? err.message : 'Stream interrupted.';
            setError(msg);
          }
        }
      } finally {
        abortRef.current = null;
        setStreaming(false);
        setThinking(false);
      }
    },
    [accessToken, freelancer.freelancer_id, freelancer.project_id, messages, streaming, syncBriefEditorFields],
  );

  const handleConfirmBrief = async (e: FormEvent) => {
    e.preventDefault();
    if (!accessToken || confirmingBrief) return;
    setConfirmingBrief(true);
    setError('');
    try {
      const features = briefFeaturesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await confirmFreelancerAiProjectBrief(accessToken, {
        project_id: freelancer.project_id,
        freelancer_id: freelancer.freelancer_id,
        project: projectBrief?.project || discoveryState?.project_label || 'Custom Project',
        business: briefBusiness.trim(),
        objective: briefObjective.trim(),
        features,
        payment_requirements: briefPayment.trim(),
        design_preferences: briefDesign.trim(),
        budget: briefBudget.trim(),
        deadline: briefDeadline.trim(),
      });
      setDiscoveryState(res.discovery_state);
      syncBriefEditorFields(res.brief);
      setShowBriefEditor(false);
      if (res.message?.content) {
        setMessages((prev) => [
          ...prev,
          {
            id: `brief-${Date.now()}`,
            role: 'assistant',
            content: res.message!.content,
            timestamp: formatBubbleTime(),
            model: 'system',
          },
        ]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to confirm Project Brief.');
    } finally {
      setConfirmingBrief(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(draft);
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!streaming && draft.trim()) {
        void sendMessage(draft);
      }
    }
  };

  const clearConversation = async () => {
    if (streaming) stopGeneration();
    setError('');
    try {
      if (accessToken) {
        const res = await clearFreelancerAiConversationAsClient(
          accessToken,
          freelancer.project_id,
          freelancer.freelancer_id,
        );
        setDiscoveryState(res.discovery_state);
      } else {
        setDiscoveryState(null);
      }
      setMessages([]);
      setProjectBrief(null);
      setShowBriefEditor(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear conversation.');
    }
  };

  const ownInitials = (profile?.full_name || 'You').slice(0, 2).toUpperCase();

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-slate-50 dark:bg-[#050505]">
      {/* Freelancer AI Assistant Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-cyan-500/[0.06] px-4 py-2.5 sm:px-6 dark:border-[#242424] dark:bg-[#0B1217]">
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative shrink-0">
            {freelancer.avatar_url ? (
              <img
                src={freelancer.avatar_url}
                alt={`${freelancer.full_name} AI`}
                className="h-9 w-9 rounded-full object-cover ring-2 ring-[#00C8F5]/50"
              />
            ) : (
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-[#00C8F5] to-[#B85CFF] text-xs font-bold text-white">
                <Bot className="h-4 w-4" />
              </div>
            )}
            <span
              className={`absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border border-white text-white dark:border-[#0B1217] ${
                streaming ? 'animate-pulse bg-[#B85CFF]' : 'bg-[#00C8F5]'
              }`}
              title="AI Assistant"
            >
              <Sparkles className="h-2.5 w-2.5" />
            </span>
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-xs font-bold text-slate-900 sm:text-sm dark:text-white">
                {freelancer.full_name}
              </h2>
              <span className="rounded-full border border-[#00C8F5]/40 bg-[#00C8F5]/10 px-2 py-0.5 text-[10px] font-semibold text-[#0086A8] dark:text-[#00C8F5]">
                Personal AI Assistant
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    streaming ? 'animate-ping bg-[#00C8F5]' : 'bg-emerald-500'
                  }`}
                />
                {streaming ? 'Processing…' : 'Online'}
              </span>
            </div>
            <p className="truncate text-[11px] text-slate-500 dark:text-zinc-400">
              AI-generated responses powered by ORVYN + Qwen3:4B • Not {freelancer.full_name} in person
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {projectBrief && (
            <button
              type="button"
              onClick={() => setShowBriefEditor((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                projectBrief.confirmed_by_client
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-[#00C8F5]/50 bg-[#00C8F5]/15 text-[#0086A8] dark:text-[#00C8F5]'
              }`}
            >
              {projectBrief.confirmed_by_client ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" /> Brief Confirmed
                </>
              ) : (
                <>
                  <Edit3 className="h-3.5 w-3.5" /> Review &amp; Confirm Brief
                </>
              )}
            </button>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => void clearConversation()}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:border-rose-400 hover:text-rose-500 dark:border-[#242424] dark:bg-[#141414] dark:text-zinc-300"
            >
              <Trash2 className="h-3 w-3" /> Clear chat
            </button>
          )}
        </div>
      </div>

      {/* Persistent Project Discovery Status Strip */}
      {discoveryState?.project_detected && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white/90 px-4 py-1.5 text-[11px] sm:px-6 dark:border-[#242424] dark:bg-[#0D1014]">
          <div className="flex flex-wrap items-center gap-2">
            <ClipboardCheck className="h-3.5 w-3.5 text-[#00C8F5]" />
            <span className="font-semibold text-slate-800 dark:text-zinc-100">
              {discoveryState.project_label || 'Project Discovery'}
            </span>
            <span className="rounded-full bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold capitalize text-[#0086A8] dark:text-[#00C8F5]">
              {discoveryState.discovery_stage.replace(/_/g, ' ')}
            </span>
            {typeof discoveryState.collected?.business_name === 'string' &&
              discoveryState.collected.business_name && (
                <span className="text-slate-500 dark:text-zinc-400">
                  Business: <strong className="text-slate-700 dark:text-zinc-200">{discoveryState.collected.business_name}</strong>
                </span>
              )}
          </div>
          <span className="text-slate-500 dark:text-zinc-400">
            {discoveryState.missing_requirements.length > 0
              ? `${discoveryState.missing_requirements.length} key details remaining`
              : 'Ready to confirm brief'}
          </span>
        </div>
      )}

      {/* Editable Structured Project Brief Review Panel */}
      {showBriefEditor && projectBrief && (
        <form
          onSubmit={handleConfirmBrief}
          className="shrink-0 space-y-3 border-b border-slate-200 bg-white p-4 shadow-sm sm:px-6 dark:border-[#242424] dark:bg-[#0E1319]"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#0086A8] dark:text-[#00C8F5]">
              Editable Project Brief — {projectBrief.project}
            </h3>
            <button
              type="button"
              onClick={() => setShowBriefEditor(false)}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-white"
              aria-label="Close brief editor"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="text-[10px] font-semibold text-slate-500">Business Name</label>
              <input
                type="text"
                value={briefBusiness}
                onChange={(e) => setBriefBusiness(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151A22] dark:text-white"
              />
            </div>
            <div>
              <label className="text-[10px] font-semibold text-slate-500">Objective</label>
              <input
                type="text"
                value={briefObjective}
                onChange={(e) => setBriefObjective(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151A22] dark:text-white"
              />
            </div>
            <div>
              <label className="text-[10px] font-semibold text-slate-500">Payment / Ordering</label>
              <input
                type="text"
                value={briefPayment}
                onChange={(e) => setBriefPayment(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151A22] dark:text-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-[10px] font-semibold text-slate-500">Features (comma-separated)</label>
              <input
                type="text"
                value={briefFeaturesText}
                onChange={(e) => setBriefFeaturesText(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151A22] dark:text-white"
              />
            </div>
            <div>
              <label className="text-[10px] font-semibold text-slate-500">Design Style</label>
              <input
                type="text"
                value={briefDesign}
                onChange={(e) => setBriefDesign(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151A22] dark:text-white"
              />
            </div>
            <div>
              <label className="text-[10px] font-semibold text-slate-500">Proposed Budget</label>
              <input
                type="text"
                value={briefBudget}
                onChange={(e) => setBriefBudget(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151A22] dark:text-white"
              />
            </div>
            <div>
              <label className="text-[10px] font-semibold text-slate-500">Expected Deadline</label>
              <input
                type="text"
                value={briefDeadline}
                onChange={(e) => setBriefDeadline(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 dark:border-[#242424] dark:bg-[#151A22] dark:text-white"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={confirmingBrief}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {confirmingBrief ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                Confirm &amp; Save Brief
              </button>
            </div>
          </div>
          <p className="text-[10px] text-slate-500 dark:text-zinc-400">
            Saving confirms your brief in project requirements. Final scope, budget, and schedule still require {freelancer.full_name}&apos;s direct acceptance.
          </p>
        </form>
      )}

      {/* Scrollable AI Message Thread (Hidden Scrollbar) */}
      <div className="chat-scroll-hidden min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-8">
        {loadingHistory ? (
          <div className="flex h-full min-h-[200px] items-center justify-center text-xs text-slate-500 dark:text-zinc-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#00C8F5]" /> Loading conversation &amp; discovery state…
          </div>
        ) : messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-3xl flex-col items-center justify-center space-y-6 py-8 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#00C8F5]/30 bg-[#00C8F5]/10 text-[#00C8F5]">
              <Bot className="h-7 w-7" />
            </div>
            <div className="space-y-2">
              <h3 className="text-base font-bold text-slate-900 sm:text-lg dark:text-white">
                Ask {freelancer.full_name}&apos;s Personal AI Assistant
              </h3>
              <p className="max-w-xl text-xs leading-relaxed text-slate-600 sm:text-sm dark:text-zinc-400">
                I&apos;m {freelancer.full_name}&apos;s AI assistant. I can answer questions about documented skills &amp; working style, or gather your project requirements step by step before sharing them with {freelancer.full_name}.
              </p>
            </div>

            <div className="grid w-full gap-2.5 sm:grid-cols-2">
              {STARTER_PROMPTS.map((qp) => (
                <button
                  key={qp}
                  type="button"
                  onClick={() => void sendMessage(qp)}
                  className="rounded-2xl border border-slate-200 bg-white p-3.5 text-left text-xs font-medium text-slate-700 transition hover:border-[#00C8F5] hover:bg-cyan-500/[0.04] dark:border-[#242424] dark:bg-[#111418] dark:text-zinc-200 dark:hover:border-[#00C8F5]"
                >
                  <span className="block font-semibold text-[#0099C2] dark:text-[#00C8F5]">
                    Suggested prompt
                  </span>
                  <span className="mt-1 block">{qp}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => {
            const isUser = m.role === 'user';
            return (
              <div
                key={m.id}
                className={`flex items-start gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                {!isUser && (
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#00C8F5]/40 bg-[#00C8F5]/15 text-[#00C8F5]">
                    <Bot className="h-4 w-4" />
                  </div>
                )}

                <div
                  className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm shadow-sm sm:max-w-[78%] ${
                    isUser
                      ? 'rounded-br-md bg-slate-900 text-white dark:bg-[#242424]'
                      : 'rounded-bl-md border border-slate-200 bg-white text-slate-900 dark:border-[#00C8F5]/30 dark:bg-[#0E161C] dark:text-zinc-100'
                  }`}
                >
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`text-[11px] font-semibold ${
                        isUser ? 'text-zinc-300' : 'text-[#0099C2] dark:text-[#00C8F5]'
                      }`}
                    >
                      {isUser
                        ? 'You'
                        : `${freelancer.full_name} • Personal AI Assistant (${m.model || 'qwen3:4b'})`}
                    </span>
                    <span className="text-[10px] opacity-60">{m.timestamp}</span>
                  </div>

                  {isUser ? (
                    <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{m.content}</p>
                  ) : m.failed ? (
                    <div className="space-y-2 text-xs text-rose-500 dark:text-rose-300">
                      <p>Response generation failed.</p>
                      {m.promptForRetry && (
                        <button
                          type="button"
                          onClick={() => void sendMessage(m.promptForRetry || lastPrompt, true)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          <RefreshCw className="h-3.5 w-3.5" /> Retry response
                        </button>
                      )}
                    </div>
                  ) : m.content ? (
                    <MarkdownMessage content={m.content} />
                  ) : (
                    <div className="flex items-center gap-2 py-1 text-xs text-[#00C8F5]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Thinking with {freelancer.full_name}&apos;s AI context…</span>
                    </div>
                  )}
                </div>

                {isUser && (
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#B85CFF] to-[#EC45F5] text-[10px] font-bold text-white">
                    {ownInitials}
                  </div>
                )}
              </div>
            );
          })
        )}

        {thinking && messages[messages.length - 1]?.role !== 'assistant' && (
          <div className="flex items-center gap-2 text-xs text-[#00C8F5]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Freelancer AI Assistant is thinking…</span>
          </div>
        )}

        {error && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-300">
            <span>{error}</span>
            {lastPrompt && (
              <button
                type="button"
                onClick={() => void sendMessage(lastPrompt, true)}
                className="inline-flex items-center gap-1 rounded-xl bg-rose-500 px-3 py-1 text-xs font-semibold text-white"
              >
                <RefreshCw className="h-3 w-3" /> Retry
              </button>
            )}
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Fixed Bottom Multiline AI Composer */}
      <form
        onSubmit={handleSubmit}
        className="shrink-0 space-y-2 border-t border-slate-200 bg-white px-4 py-3 sm:px-6 dark:border-[#242424] dark:bg-[#0A0A0A]"
      >
        <div className="flex items-end gap-2">
          <textarea
            rows={1}
            maxLength={4000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            disabled={streaming}
            placeholder={`Ask ${freelancer.full_name}'s Personal AI Assistant or describe your project… (Enter to send)`}
            className="max-h-36 min-h-[42px] flex-1 resize-y rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-[#00C8F5] focus:outline-none disabled:opacity-60 dark:border-[#242424] dark:bg-[#151515] dark:text-white dark:placeholder-zinc-500"
          />

          {streaming ? (
            <button
              type="button"
              onClick={stopGeneration}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 text-xs font-semibold text-rose-600 hover:bg-rose-500/25 dark:text-rose-300"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!draft.trim()}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[#00C8F5] px-4 text-xs font-semibold text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              <span>Ask AI</span>
            </button>
          )}
        </div>

        <p className="text-[11px] text-slate-400 dark:text-zinc-500">
          Conversation &amp; project discovery progress save automatically to Supabase. Final scope, budget, and timeline commitments require {freelancer.full_name}&apos;s approval.
        </p>
      </form>
    </div>
  );
}
