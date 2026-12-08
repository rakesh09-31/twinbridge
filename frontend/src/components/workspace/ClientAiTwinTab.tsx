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
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  controlClientDiscovery,
  deleteClientFact,
  fetchClientAiConversation,
  fetchClientAiTwinProject,
  fetchClientDiscoveryStatus,
  sendClientAiChat,
  updateClientFact,
} from '../../services/api';
import type { ClientAiMessage, DiscoveryProgressInfo } from '../../types/aiTwin';
import type { ClientMemoryFact, ConnectedFreelancerItem } from '../../types/clientWorkspace';

interface ClientAiTwinTabProps {
  freelancer: ConnectedFreelancerItem;
}

export function ClientAiTwinTab({ freelancer }: ClientAiTwinTabProps) {
  const { session } = useAuth();
  const accessToken = session?.access_token || '';
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ClientAiMessage[]>([]);
  const [confirmedFacts, setConfirmedFacts] = useState<ClientMemoryFact[]>([]);
  const [unconfirmedFacts, setUnconfirmedFacts] = useState<ClientMemoryFact[]>([]);
  const [discovery, setDiscovery] = useState<DiscoveryProgressInfo | null>(null);
  const [showMemory, setShowMemory] = useState(false);
  const [editingFactId, setEditingFactId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const refreshLearningState = useCallback(async () => {
    if (!accessToken) return;
    const disc = await fetchClientDiscoveryStatus(accessToken);
    setDiscovery(disc.discovery);
    setConfirmedFacts(disc.confirmed || []);
    setUnconfirmedFacts(disc.unconfirmed || []);
  }, [accessToken]);

  const loadTwin = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError('');
    try {
      const [projDash, disc] = await Promise.all([
        fetchClientAiTwinProject(accessToken, freelancer.project_id),
        fetchClientDiscoveryStatus(accessToken),
      ]);
      setDiscovery(disc.discovery);
      setConfirmedFacts(disc.confirmed || []);
      setUnconfirmedFacts(disc.unconfirmed || []);

      const existingConv = projDash.conversations?.[0];
      if (existingConv) {
        setConversationId(existingConv.id);
        const detail = await fetchClientAiConversation(accessToken, existingConv.id);
        setMessages(detail.messages || []);
      } else {
        setConversationId(null);
        setMessages([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your Client AI Twin.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, freelancer.project_id]);

  useEffect(() => {
    void loadTwin();
  }, [loadTwin]);

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    if (!accessToken || !draft.trim() || sending) return;
    setSending(true);
    setError('');
    try {
      const res = await sendClientAiChat(accessToken, {
        project_id: freelancer.project_id,
        conversation_id: conversationId,
        message: draft.trim(),
      });
      if (res.conversation?.id) setConversationId(res.conversation.id);
      const next: ClientAiMessage[] = [];
      if (res.user_message) next.push(res.user_message);
      if (res.ai_message) next.push(res.ai_message);
      setMessages((prev) => [...prev, ...next]);
      setDraft('');
      if (!res.ai_available && res.error) {
        setError(res.error);
      }
      await refreshLearningState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Client AI Twin request failed.');
    } finally {
      setSending(false);
    }
  };

  const handleDiscoveryAction = async (action: 'start' | 'pause' | 'resume' | 'stop') => {
    if (!accessToken) return;
    const res = await controlClientDiscovery(accessToken, action);
    setDiscovery(res.discovery);
  };

  const handleConfirmFact = async (fact: ClientMemoryFact, confirm: boolean) => {
    if (!accessToken) return;
    await updateClientFact(accessToken, fact.id, {
      is_confirmed: confirm,
      is_shareable_with_freelancer: confirm ? fact.is_shareable_with_freelancer : false,
      status_label: confirm ? 'confirmed' : 'rejected',
    });
    await refreshLearningState();
  };

  const handleToggleShareable = async (fact: ClientMemoryFact) => {
    if (!accessToken) return;
    await updateClientFact(accessToken, fact.id, {
      is_shareable_with_freelancer: !fact.is_shareable_with_freelancer,
    });
    await refreshLearningState();
  };

  const handleSaveEdit = async (factId: string) => {
    if (!accessToken || !editingText.trim()) return;
    await updateClientFact(accessToken, factId, { content: editingText.trim() });
    setEditingFactId(null);
    setEditingText('');
    await refreshLearningState();
  };

  const handleDeleteFact = async (factId: string) => {
    if (!accessToken) return;
    await deleteClientFact(accessToken, factId);
    setConfirmedFacts((prev) => prev.filter((f) => f.id !== factId));
    setUnconfirmedFacts((prev) => prev.filter((f) => f.id !== factId));
  };

  const discStatus = discovery?.status || 'active';

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-purple-500/5 px-4 py-2 text-[11px] text-[#B85CFF] dark:border-[#242424]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <Bot className="h-3.5 w-3.5" /> Your Client AI Twin (Private Personal Assistant)
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
              discStatus === 'active'
                ? 'bg-emerald-500/15 text-emerald-300'
                : discStatus === 'paused'
                  ? 'bg-amber-500/15 text-amber-300'
                  : 'bg-zinc-700 text-zinc-300'
            }`}
          >
            Discovery: {discStatus}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {discStatus !== 'active' ? (
            <button
              type="button"
              onClick={() => void handleDiscoveryAction(discStatus === 'paused' ? 'resume' : 'start')}
              className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
            >
              <Play className="h-2.5 w-2.5" /> {discStatus === 'paused' ? 'Resume' : 'Start Learning'}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void handleDiscoveryAction('pause')}
                className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300 hover:bg-amber-500/20"
              >
                <Pause className="h-2.5 w-2.5" /> Pause
              </button>
              <button
                type="button"
                onClick={() => void handleDiscoveryAction('stop')}
                className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/20"
              >
                <Square className="h-2.5 w-2.5" /> Stop Questions
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setShowMemory((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full border border-[#B85CFF]/40 px-2.5 py-0.5 font-semibold hover:bg-[#B85CFF]/15"
          >
            <Sparkles className="h-3 w-3" />
            Knowledge ({confirmedFacts.length} confirmed / {unconfirmedFacts.length} pending)
          </button>
        </div>
      </div>

      {showMemory && (
        <div className="max-h-64 overflow-y-auto border-b border-slate-200 bg-slate-50 p-3 text-xs dark:border-[#242424] dark:bg-[#121018] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-slate-900 dark:text-white">
              Learned Profile & Sharing Permissions
            </p>
            {discovery && (
              <div className="flex items-center gap-2 text-[10px] text-zinc-400">
                <span>
                  Progress: {discovery.completed_categories_count}/{discovery.total_categories} categories ({discovery.progress_percent}%)
                </span>
                <div className="h-1.5 w-20 overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="h-full bg-gradient-to-r from-[#B85CFF] to-[#00C8F5]"
                    style={{ width: `${discovery.progress_percent}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {unconfirmedFacts.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wide text-amber-400">
                Unconfirmed Observations ({unconfirmedFacts.length})
              </p>
              {unconfirmedFacts.map((f) => (
                <div key={f.id} className="flex items-start justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <span className="text-[10px] uppercase text-amber-300">
                      Unconfirmed • {(f.knowledge_category || f.memory_type).replace(/_/g, ' ')}
                      {typeof f.confidence === 'number' ? ` • ${Math.round(f.confidence * 100)}% conf.` : ''}
                    </span>
                    {editingFactId === f.id ? (
                      <div className="mt-1 flex gap-1.5">
                        <input
                          type="text"
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          className="flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-white"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveEdit(f.id)}
                          className="rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white"
                        >
                          Save
                        </button>
                      </div>
                    ) : (
                      <p className="text-zinc-200">{f.content}</p>
                    )}
                    {f.evidence && <p className="mt-0.5 text-[10px] text-zinc-400">Evidence: {f.evidence}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      title="Confirm"
                      onClick={() => void handleConfirmFact(f, true)}
                      className="rounded-lg bg-emerald-500/20 p-1.5 text-emerald-300"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Edit"
                      onClick={() => {
                        setEditingFactId(f.id);
                        setEditingText(f.content);
                      }}
                      className="rounded-lg bg-zinc-800 p-1.5 text-zinc-300"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Delete"
                      onClick={() => void handleDeleteFact(f.id)}
                      className="rounded-lg bg-rose-500/20 p-1.5 text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {confirmedFacts.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-400">
                Confirmed Knowledge ({confirmedFacts.length})
              </p>
              {confirmedFacts.map((f) => (
                <div key={f.id} className="flex items-start justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <span className="text-[10px] uppercase text-emerald-300">
                      Confirmed • {(f.knowledge_category || f.memory_type).replace(/_/g, ' ')} •{' '}
                      {f.is_shareable_with_freelancer ? 'Shareable with Freelancer' : 'Private'}
                    </span>
                    {editingFactId === f.id ? (
                      <div className="mt-1 flex gap-1.5">
                        <input
                          type="text"
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          className="flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-white"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveEdit(f.id)}
                          className="rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white"
                        >
                          Save
                        </button>
                      </div>
                    ) : (
                      <p className="text-zinc-200">{f.content}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      title={f.is_shareable_with_freelancer ? 'Make Private' : 'Allow Freelancer Access'}
                      onClick={() => void handleToggleShareable(f)}
                      className="rounded-lg bg-zinc-800 p-1.5 text-cyan-300"
                    >
                      {f.is_shareable_with_freelancer ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      type="button"
                      title="Edit"
                      onClick={() => {
                        setEditingFactId(f.id);
                        setEditingText(f.content);
                      }}
                      className="rounded-lg bg-zinc-800 p-1.5 text-zinc-300"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Mark Unconfirmed"
                      onClick={() => void handleConfirmFact(f, false)}
                      className="rounded-lg bg-zinc-800 p-1.5 text-zinc-300"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Delete"
                      onClick={() => void handleDeleteFact(f.id)}
                      className="rounded-lg bg-rose-500/20 p-1.5 text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {confirmedFacts.length === 0 && unconfirmedFacts.length === 0 && (
            <p className="text-[11px] text-zinc-400">
              Chat with your AI Twin to teach it your design, work, and technical preferences.
            </p>
          )}
        </div>
      )}

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {loading ? (
          <div className="flex items-center justify-center py-10 text-xs text-zinc-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading your AI Twin…
          </div>
        ) : messages.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-zinc-400">
            Ask your personal Client AI Twin to summarize this project, detect missing requirements, or continue your personal preference discovery.
          </div>
        ) : (
          messages.map((m) => {
            const isUser = m.sender_role === 'client';
            return (
              <div key={m.id} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-xs ${
                    isUser
                      ? 'bg-[#242424] text-white'
                      : 'border border-[#B85CFF]/40 bg-[#171120] text-zinc-100'
                  }`}
                >
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <p className="text-[10px] font-semibold text-[#B85CFF]">
                      {isUser ? 'You' : 'Your Client AI Twin'}
                    </p>
                    {!isUser && m.metadata?.is_discovery_question && (
                      <span className="rounded-full bg-[#B85CFF]/20 px-2 py-0.5 text-[9px] font-semibold text-[#E5B8FF]">
                        Discovery Question
                        {m.metadata.discovery_question_category
                          ? ` • ${m.metadata.discovery_question_category.replace(/_/g, ' ')}`
                          : ''}
                      </span>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                  <p className="mt-1 text-right text-[10px] opacity-60">
                    {m.created_at ? new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                  </p>
                </div>
              </div>
            );
          })
        )}
        {sending && (
          <div className="flex items-center gap-2 text-xs text-[#B85CFF]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Client AI Twin is thinking…
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
            {error}
          </div>
        )}
      </div>

      <form
        onSubmit={handleSend}
        className="flex items-center gap-2 border-t border-slate-200 bg-white p-3 dark:border-[#242424] dark:bg-[#0A0A0A]"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Message your personal Client AI Twin…"
          className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:border-[#B85CFF] focus:outline-none dark:border-[#242424] dark:bg-[#151515] dark:text-white dark:placeholder-zinc-500"
        />
        <button
          type="submit"
          disabled={sending || !draft.trim()}
          className="tb-hero-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" /> Send
        </button>
      </form>
    </div>
  );
}
