import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Sparkles, X } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { PersonalMemoryManager } from '../components/ai/PersonalMemoryManager';
import {
  PersonalTwinChatShell,
  type TwinChatBubble,
} from '../components/ai/PersonalTwinChatShell';
import { PersonalTwinMemoryModal } from '../components/ai/PersonalTwinMemoryModal';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import {
  analyzePersonalZipOrDoc,
  controlClientDiscovery,
  decideDesignSuggestion,
  deleteClientAiConversation,
  fetchClientAiConversation,
  fetchClientAiConversations,
  fetchClientAiTwinOverview,
  fetchClientAiTwinProject,
  fetchClientDiscoveryStatus,
  respondToApprovalRequest,
  sendClientAiChat,
  streamClientAiChat,
} from '../services/api';
import type {
  ClientAiConversation,
  ClientAiMessage,
  ClientAiOverviewResponse,
  ClientAiProjectDashboardResponse,
  DiscoveryProgressInfo,
} from '../types/aiTwin';

const STARTER_PROMPTS = [
  'Hello! Get to know my preferences.',
  'I prefer modern, minimal dark-theme websites.',
  'What do you know about my style so far?',
  'Help me plan my next project design.',
];

function formatTime(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function toBubble(m: ClientAiMessage, learnedNote?: string | null): TwinChatBubble {
  return {
    id: m.id,
    role: m.sender_role === 'client' ? 'owner' : 'assistant',
    content: m.content,
    timestamp: formatTime(m.created_at),
    learnedNote: learnedNote || null,
    status: m.status,
  };
}

export function ClientAiTwinPage() {
  const { projectId: routeProjectId } = useParams<{ projectId?: string }>();
  const navigate = useNavigate();
  const { session } = useAuth();
  const accessToken = session?.access_token || '';

  const [overview, setOverview] = useState<ClientAiOverviewResponse | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(routeProjectId || '');
  const [dashboard, setDashboard] = useState<ClientAiProjectDashboardResponse | null>(null);
  const [recentConversations, setRecentConversations] = useState<ClientAiConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<TwinChatBubble[]>([]);
  const [discovery, setDiscovery] = useState<DiscoveryProgressInfo | null>(null);
  const [unconfirmedCount, setUnconfirmedCount] = useState(0);

  const [streamMode, setStreamMode] = useState(true);
  const [streaming, setStreaming] = useState(false);
  const [sending, setSending] = useState(false);
  const [attachingFile, setAttachingFile] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memoryRefreshKey, setMemoryRefreshKey] = useState(0);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setSelectedProjectId(routeProjectId || '');
  }, [routeProjectId]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const loadDiscoveryAndMemories = useCallback(async () => {
    if (!accessToken) return;
    try {
      const disc = await fetchClientDiscoveryStatus(accessToken);
      setDiscovery(disc.discovery);
      setUnconfirmedCount((disc.unconfirmed || []).length);
    } catch {
      // keep non-fatal
    }
  }, [accessToken]);

  const loadOverview = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    try {
      const [ov] = await Promise.all([
        fetchClientAiTwinOverview(accessToken),
        loadDiscoveryAndMemories(),
      ]);
      setOverview(ov);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load My AI Twin.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, loadDiscoveryAndMemories]);

  const loadRecentConversations = useCallback(async () => {
    if (!accessToken) return;
    try {
      const res = await fetchClientAiConversations(accessToken, selectedProjectId || undefined);
      setRecentConversations(res.conversations || []);
    } catch {
      // keep existing sidebar items non-fatal
    }
  }, [accessToken, selectedProjectId]);

  const loadConversation = useCallback(async () => {
    if (!accessToken) return;
    // Always open Client AI Twin with a fresh empty chat while preserving all saved Recent Chats.
    setActiveConvId(null);
    setMessages([]);
    if (!selectedProjectId) {
      setDashboard(null);
      await loadRecentConversations();
      return;
    }
    try {
      const [projDash] = await Promise.all([
        fetchClientAiTwinProject(accessToken, selectedProjectId),
        loadRecentConversations(),
      ]);
      setDashboard(projDash);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project workspace.');
    }
  }, [accessToken, loadRecentConversations, selectedProjectId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadConversation();
  }, [loadConversation]);

  const handleStopStreaming = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setSending(false);
  };

  const handleNewChat = async () => {
    if (!accessToken || sending) return;
    setError(null);
    // Keep previous conversation safely persisted and visible in Recent Chats;
    // start a clean empty draft whose unique conversation ID is created on first message (no duplicate empty rows).
    setActiveConvId(null);
    setMessages([]);
    await loadRecentConversations();
  };

  const handleSend = async (text: string) => {
    const clean = text.trim();
    if (!clean || !accessToken || sending) return;
    setSending(true);
    setError(null);

    if (streamMode) {
      const tempUserId = `stream-u-${Date.now()}`;
      const tempAiId = `stream-a-${Date.now()}`;
      const nowLabel = formatTime();
      const controller = new AbortController();
      abortRef.current = controller;
      setStreaming(true);

      setMessages((prev) => [
        ...prev,
        { id: tempUserId, role: 'owner', content: clean, timestamp: nowLabel },
        { id: tempAiId, role: 'assistant', content: '', timestamp: nowLabel },
      ]);

      try {
        const terminal = await streamClientAiChat(
          accessToken,
          { project_id: selectedProjectId || null, conversation_id: activeConvId, message: clean },
          (chunk) => {
            if (!chunk.done && chunk.content) {
              setMessages((prev) =>
                prev.map((m) => (m.id === tempAiId ? { ...m, content: `${m.content}${chunk.content}` } : m)),
              );
            }
          },
          controller.signal,
        );
        if (terminal?.conversation?.id) setActiveConvId(terminal.conversation.id);
        setMessages((prev) => {
          const withoutTemp = prev.filter((m) => m.id !== tempUserId && m.id !== tempAiId);
          const next = [...withoutTemp];
          if (terminal?.user_message) next.push(toBubble(terminal.user_message));
          if (terminal?.ai_message) next.push(toBubble(terminal.ai_message));
          return next;
        });
        if (terminal && terminal.ai_available === false && terminal.error) {
          setError(terminal.error);
        }
        await Promise.all([loadDiscoveryAndMemories(), loadRecentConversations()]);
        setMemoryRefreshKey((k) => k + 1);
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setError(err instanceof Error ? err.message : 'Failed to reach My AI Twin.');
        }
      } finally {
        abortRef.current = null;
        setStreaming(false);
        setSending(false);
      }
      return;
    }

    const tempUserId = `u-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: tempUserId, role: 'owner', content: clean, timestamp: formatTime() },
    ]);

    try {
      const res = await sendClientAiChat(accessToken, {
        project_id: selectedProjectId || null,
        conversation_id: activeConvId,
        message: clean,
      });
      setActiveConvId(res.conversation.id);
      const extracted = res.memory_updates?.extracted || [];
      const learnedNote =
        extracted.length > 0 && extracted[0]?.content
          ? `Remembered: ${extracted[0].content}`
          : null;

      setMessages((prev) => {
        const withoutTemp = prev.filter((m) => m.id !== tempUserId);
        const next = [...withoutTemp];
        if (res.user_message) next.push(toBubble(res.user_message));
        if (res.ai_message) next.push(toBubble(res.ai_message, learnedNote));
        return next;
      });
      if (!res.ai_available && res.error) {
        setError(res.error);
      }
      await Promise.all([loadDiscoveryAndMemories(), loadRecentConversations()]);
      setMemoryRefreshKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message to My AI Twin.');
    } finally {
      setSending(false);
    }
  };

  const handleAttachFile = async (file: File) => {
    if (!accessToken || attachingFile) return;
    setAttachingFile(true);
    setError(null);
    try {
      const res = await analyzePersonalZipOrDoc(accessToken, file, true);
      const count = res.proposed_memories?.length ?? 0;
      const summaryMsg: TwinChatBubble = {
        id: `attach-${Date.now()}`,
        role: 'assistant',
        timestamp: formatTime(),
        content: res.accessible
          ? `I inspected **${file.name}** and saved ${count} observation${count === 1 ? '' : 's'} to review in your Memory panel.`
          : `I couldn't extract preferences from **${file.name}** (${res.error || 'unsupported file'}).`,
        learnedNote: count > 0 ? `${count} observation(s) added for review in Memory` : null,
      };
      setMessages((prev) => [...prev, summaryMsg]);
      await Promise.all([loadDiscoveryAndMemories(), loadRecentConversations()]);
      setMemoryRefreshKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to inspect attachment.');
    } finally {
      setAttachingFile(false);
    }
  };

  const handleDiscoveryAction = async (action: 'start' | 'pause' | 'resume' | 'stop') => {
    if (!accessToken) return;
    const res = await controlClientDiscovery(accessToken, action);
    setDiscovery(res.discovery);
  };

  const handleSuggestionDecision = async (id: string, status: 'approved' | 'rejected') => {
    if (!accessToken) return;
    await decideDesignSuggestion(accessToken, id, status);
    await Promise.all([loadConversation(), loadDiscoveryAndMemories()]);
  };

  const handleApprovalDecision = async (id: string, decision: 'approved' | 'rejected') => {
    if (!accessToken) return;
    await respondToApprovalRequest(accessToken, id, decision);
    await Promise.all([loadConversation(), loadDiscoveryAndMemories()]);
  };

  const discStatus = discovery?.status || 'active';

  return (
    <PortalLayout portalRole="client" fullScreenChat>
      <PersonalTwinChatShell
        messages={messages}
        loading={loading}
        sending={sending}
        streaming={streaming}
        aiOnline={Boolean(overview?.ollama.available)}
        error={error}
        starterPrompts={STARTER_PROMPTS}
        emptyGreeting="Hello! I am your personal AI Twin."
        emptySubtitle="I learn your tastes, design style, and goals naturally through conversation so I can represent you better."
        composerPlaceholder="Message My AI Twin (say 'Stop asking questions' anytime)..."
        discoveryStatus={discStatus}
        pendingMemoryCount={unconfirmedCount}
        streamMode={streamMode}
        onToggleStreamMode={() => setStreamMode((v) => !v)}
        onSend={handleSend}
        onStopStreaming={handleStopStreaming}
        onNewChat={handleNewChat}
        onOpenMemory={() => setMemoryOpen(true)}
        onDiscoveryAction={handleDiscoveryAction}
        onRefresh={loadOverview}
        onAttachFile={handleAttachFile}
        attachingFile={attachingFile}
        projects={(overview?.projects ?? []).map((p) => ({ id: p.id, label: p.project_title }))}
        selectedProjectId={selectedProjectId}
        onChangeProject={(nextId) => {
          setSelectedProjectId(nextId);
          navigate(nextId ? `/client/ai-twin/${nextId}` : '/client/ai-twin');
        }}
        recentConversations={recentConversations.map((c) => ({
          id: c.id,
          title: c.title,
          updated_at: c.updated_at,
        }))}
        activeConversationId={activeConvId}
        onSelectConversation={async (cid) => {
          if (!accessToken) return;
          setError(null);
          setActiveConvId(cid);
          const convData = await fetchClientAiConversation(accessToken, cid);
          setMessages((convData.messages || []).map((m) => toBubble(m)));
        }}
        onDeleteConversation={async (cid) => {
          if (!accessToken) return;
          await deleteClientAiConversation(accessToken, cid);
          if (activeConvId === cid) {
            setActiveConvId(null);
            setMessages([]);
          }
          await loadRecentConversations();
        }}
      />

      <PersonalTwinMemoryModal
        open={memoryOpen}
        onClose={() => setMemoryOpen(false)}
        title="My AI Twin — Memory & Preferences"
        discoveryStatus={discStatus}
        onDiscoveryAction={handleDiscoveryAction}
        extraSections={
          dashboard && ((dashboard.suggestions?.length ?? 0) > 0 || (dashboard.approvals?.length ?? 0) > 0) ? (
            <div className="space-y-4">
              {(dashboard.suggestions?.length ?? 0) > 0 && (
                <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-[#242424] dark:bg-[#0D1017]">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-white">
                    <Sparkles className="h-3.5 w-3.5 text-[#B85CFF]" />
                    Project Design Suggestions
                  </h3>
                  <div className="mt-3 space-y-2">
                    {dashboard.suggestions.map((s) => (
                      <div key={s.id} className="rounded-xl border border-slate-100 p-3 text-xs dark:border-white/10">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white">{s.title}</span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase dark:bg-white/10">
                            {s.status}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-600 dark:text-zinc-300">{s.recommended_solution}</p>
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
                  </div>
                </section>
              )}

              {(dashboard.approvals?.length ?? 0) > 0 && (
                <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-[#242424] dark:bg-[#0D1017]">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-white">
                    Pending Approvals
                  </h3>
                  <div className="mt-3 space-y-2">
                    {dashboard.approvals.map((a) => (
                      <div key={a.id} className="rounded-xl border border-slate-100 p-3 text-xs dark:border-white/10">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold capitalize">{a.approval_type}</span>
                          <span className="text-[10px] font-bold uppercase text-amber-600">{a.status}</span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-600 dark:text-zinc-300">{a.summary}</p>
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
                  </div>
                </section>
              )}
            </div>
          ) : undefined
        }
      >
        <PersonalMemoryManager
          accessToken={accessToken}
          refreshKey={memoryRefreshKey}
          onMemoryChanged={() => void loadDiscoveryAndMemories()}
        />
      </PersonalTwinMemoryModal>
    </PortalLayout>
  );
}
