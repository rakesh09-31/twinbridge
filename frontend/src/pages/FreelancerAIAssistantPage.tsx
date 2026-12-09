import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
  controlFreelancerDiscovery,
  deleteFreelancerAiConversation,
  fetchFreelancerAiConversation,
  fetchFreelancerAiOverview,
  fetchFreelancerDiscoveryStatus,
  sendFreelancerAiChat,
  streamFreelancerAiChat,
} from '../services/api';
import type { DiscoveryProgressInfo } from '../types/aiTwin';
import type {
  FreelancerAiMemoryRecord,
  FreelancerAiMessage,
  FreelancerAiOverviewResponse,
} from '../types/freelancerAi';

const STARTER_PROMPTS = [
  'Hello! Get to know my tech stack and workflow.',
  'I mostly build with React, TypeScript, and FastAPI.',
  'Review my active project scope and missing details.',
  'Ask me about my coding architecture and preferences.',
];

const ACTIVE_CONV_STORAGE_KEY = 'tb_freelancer_twin_active_conv';

function formatTime(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function mergeUniqueMessages(list: FreelancerAiMessage[]): FreelancerAiMessage[] {
  const byId = new Map<string, FreelancerAiMessage>();
  for (const item of list) {
    if (item && item.id) byId.set(item.id, item);
  }
  return Array.from(byId.values());
}

function toBubble(m: FreelancerAiMessage, learnedNote?: string | null): TwinChatBubble {
  return {
    id: m.id,
    role: m.sender_role === 'freelancer' ? 'owner' : 'assistant',
    content: m.content,
    timestamp: formatTime(m.created_at),
    learnedNote: learnedNote || null,
    status: m.status,
  };
}

export function FreelancerAIAssistantPage() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const accessToken = session?.access_token || '';

  const [overview, setOverview] = useState<FreelancerAiOverviewResponse | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [rawMessages, setRawMessages] = useState<FreelancerAiMessage[]>([]);
  const [learnedNotesByMsgId, setLearnedNotesByMsgId] = useState<Record<string, string>>({});
  const [discovery, setDiscovery] = useState<DiscoveryProgressInfo | null>(null);
  const [learnedMemories, setLearnedMemories] = useState<FreelancerAiMemoryRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [streamMode, setStreamMode] = useState(true);
  const [streaming, setStreaming] = useState(false);
  const [attachingFile, setAttachingFile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memoryRefreshKey, setMemoryRefreshKey] = useState(0);

  const initializedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const persistActiveConv = (convId: string | null) => {
    setActiveConvId(convId);
    try {
      if (convId) sessionStorage.setItem(ACTIVE_CONV_STORAGE_KEY, convId);
      else sessionStorage.removeItem(ACTIVE_CONV_STORAGE_KEY);
    } catch {
      // storage unavailable
    }
  };

  const loadDiscovery = useCallback(async () => {
    if (!accessToken) return;
    try {
      const disc = await fetchFreelancerDiscoveryStatus(accessToken);
      setDiscovery(disc.discovery);
      setLearnedMemories(disc.memories || []);
    } catch {
      // non-fatal
    }
  }, [accessToken]);

  const loadOverview = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const [data] = await Promise.all([
        fetchFreelancerAiOverview(accessToken),
        loadDiscovery(),
      ]);
      setOverview(data);

      if (!initializedRef.current) {
        initializedRef.current = true;
        let savedConvId: string | null = null;
        try {
          savedConvId = sessionStorage.getItem(ACTIVE_CONV_STORAGE_KEY);
        } catch {
          savedConvId = null;
        }
        const candidateId =
          savedConvId && data.recent_conversations.some((c) => c.id === savedConvId)
            ? savedConvId
            : data.recent_conversations[0]?.id || null;

        if (candidateId) {
          persistActiveConv(candidateId);
          const convData = await fetchFreelancerAiConversation(accessToken, candidateId);
          setRawMessages(mergeUniqueMessages(convData.messages || []));
          if (convData.conversation?.project_id) {
            setSelectedProjectId(convData.conversation.project_id);
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load My AI Twin.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, loadDiscovery]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleSelectConversation = async (convId: string) => {
    if (!accessToken) return;
    persistActiveConv(convId);
    const convData = await fetchFreelancerAiConversation(accessToken, convId);
    setRawMessages(mergeUniqueMessages(convData.messages || []));
    setSelectedProjectId(convData.conversation?.project_id || '');
  };

  const handleDeleteConversation = async (convId: string) => {
    if (!accessToken) return;
    await deleteFreelancerAiConversation(accessToken, convId);
    if (activeConvId === convId) {
      persistActiveConv(null);
      setRawMessages([]);
    }
    await loadOverview();
  };

  const handleNewChat = () => {
    if (sending) return;
    persistActiveConv(null);
    setRawMessages([]);
    setError(null);
  };

  const handleStopStreaming = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setSending(false);
  };

  const handleSend = async (text: string) => {
    const clean = text.trim();
    if (!accessToken || !clean || sending) return;
    setSending(true);
    setError(null);

    if (streamMode) {
      const tempUserId = `stream-u-${Date.now()}`;
      const tempAiId = `stream-a-${Date.now()}`;
      const nowIso = new Date().toISOString();
      const controller = new AbortController();
      abortRef.current = controller;
      setStreaming(true);

      setRawMessages((prev) => [
        ...prev,
        {
          id: tempUserId,
          conversation_id: activeConvId || 'pending',
          project_id: selectedProjectId || null,
          sender_role: 'freelancer',
          content: clean,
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

      try {
        const terminal = await streamFreelancerAiChat(
          accessToken,
          { project_id: selectedProjectId || null, conversation_id: activeConvId, message: clean },
          (chunk) => {
            if (!chunk.done && chunk.content) {
              setRawMessages((prev) =>
                prev.map((m) => (m.id === tempAiId ? { ...m, content: `${m.content}${chunk.content}` } : m)),
              );
            }
          },
          controller.signal,
        );
        if (terminal?.conversation?.id) persistActiveConv(terminal.conversation.id);
        setRawMessages((prev) => {
          const withoutTemp = prev.filter((m) => m.id !== tempUserId && m.id !== tempAiId);
          return mergeUniqueMessages([
            ...withoutTemp,
            ...(terminal?.user_message ? [terminal.user_message] : []),
            ...(terminal?.ai_message ? [terminal.ai_message] : []),
          ]);
        });
        if (terminal && terminal.ai_available === false && terminal.error) {
          setError(terminal.error);
        }
        await Promise.all([loadDiscovery(), fetchFreelancerAiOverview(accessToken).then(setOverview).catch(() => {})]);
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

    try {
      const res = await sendFreelancerAiChat(accessToken, {
        project_id: selectedProjectId || null,
        conversation_id: activeConvId,
        message: clean,
      });
      persistActiveConv(res.conversation.id);
      if (res.ai_message?.id && res.learned_memories && res.learned_memories.length > 0) {
        setLearnedNotesByMsgId((prev) => ({
          ...prev,
          [res.ai_message!.id]: `Remembered: ${res.learned_memories![0]}`,
        }));
      }
      setRawMessages((prev) =>
        mergeUniqueMessages([
          ...prev,
          ...(res.user_message ? [res.user_message] : []),
          ...(res.ai_message ? [res.ai_message] : []),
        ]),
      );
      if (!res.ai_available && res.error) {
        setError(res.error);
      }
      await Promise.all([loadDiscovery(), fetchFreelancerAiOverview(accessToken).then(setOverview).catch(() => {})]);
      setMemoryRefreshKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reach My AI Twin.');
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
      const syntheticMsg: FreelancerAiMessage = {
        id: `attach-${Date.now()}`,
        conversation_id: activeConvId || 'pending',
        project_id: selectedProjectId || null,
        sender_role: 'freelancer_ai_assistant',
        content: res.accessible
          ? `I inspected **${file.name}** and extracted ${count} engineering/design observation${count === 1 ? '' : 's'} for your review in Memory.`
          : `I couldn't inspect **${file.name}** (${res.error || 'unsupported archive or document'}).`,
        status: 'completed',
        created_at: new Date().toISOString(),
      };
      if (count > 0) {
        setLearnedNotesByMsgId((prev) => ({
          ...prev,
          [syntheticMsg.id]: `${count} observation(s) added to Memory for confirmation`,
        }));
      }
      setRawMessages((prev) => [...prev, syntheticMsg]);
      await loadDiscovery();
      setMemoryRefreshKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to inspect archive.');
    } finally {
      setAttachingFile(false);
    }
  };

  const handleDiscoveryAction = async (action: 'start' | 'pause' | 'resume' | 'stop') => {
    if (!accessToken) return;
    await controlFreelancerDiscovery(accessToken, action);
    await loadDiscovery();
  };

  const activeProjects = overview?.projects.active ?? [];
  const modelReady = Boolean(overview?.ai_health.model_available);
  const pendingCount = learnedMemories.filter((m) => !m.is_freelancer_approved).length;
  const discStatus = discovery?.status || 'active';

  const bubbles: TwinChatBubble[] = rawMessages.map((m) =>
    toBubble(m, learnedNotesByMsgId[m.id] || null),
  );

  return (
    <PortalLayout portalRole="freelancer" fullScreenChat>
      <PersonalTwinChatShell
        messages={bubbles}
        loading={loading}
        sending={sending}
        streaming={streaming}
        aiOnline={modelReady}
        error={error}
        starterPrompts={STARTER_PROMPTS}
        emptyGreeting={`Hello${overview?.freelancer.full_name ? `, ${overview.freelancer.full_name.split(' ')[0]}` : ''}! I am your personal AI Twin.`}
        emptySubtitle="I learn your tech stack, coding style, design preferences, and workflows naturally through conversation and your authorized codebases."
        composerPlaceholder="Message My AI Twin (say 'Stop asking questions' anytime)..."
        discoveryStatus={discStatus}
        pendingMemoryCount={pendingCount}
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
        projects={activeProjects.map((p) => ({
          id: p.id,
          label: p.title || p.project_title || 'Untitled Project',
        }))}
        selectedProjectId={selectedProjectId}
        onChangeProject={(pid) => setSelectedProjectId(pid)}
        onOpenProjectWorkspace={(pid) => navigate(`/freelancer/ai-assistant/${pid}`)}
        recentConversations={overview?.recent_conversations ?? []}
        activeConversationId={activeConvId}
        onSelectConversation={handleSelectConversation}
        onDeleteConversation={handleDeleteConversation}
      />

      <PersonalTwinMemoryModal
        open={memoryOpen}
        onClose={() => setMemoryOpen(false)}
        title="My AI Twin — Memory & Technical Profile"
        discoveryStatus={discStatus}
        onDiscoveryAction={handleDiscoveryAction}
      >
        <PersonalMemoryManager
          accessToken={accessToken}
          refreshKey={memoryRefreshKey}
          onMemoryChanged={() => void loadDiscovery()}
        />
      </PersonalTwinMemoryModal>
    </PortalLayout>
  );
}
