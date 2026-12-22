import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCheck,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { DirectUserChatPanel } from '../components/chat/DirectUserChatPanel';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import {
  createOrGetProjectConversation,
  exploreFreelancerProjects,
  fetchConversationAttachmentUrl,
  fetchConversationDetail,
  fetchConversationMessages,
  fetchConversations,
  fetchProjects,
  markConversationRead,
  sendConversationMessage,
  uploadConversationAttachment,
} from '../services/api';
import type { UserRole } from '../types/auth';
import type {
  ChatMessage,
  ConversationDetailResponse,
  ConversationSummary,
  UploadedChatAttachmentDraft,
} from '../types/chat';
import type { Project } from '../types/portal';
import {
  computeMessageDeliveryStatus,
  formatMessageTime,
  mergeUniqueMessagesChronological,
  shouldGroupWithPrevious,
  validateChatAttachmentFile,
  validateChatMessageDraft,
} from '../utils/chat';
import { formatDateShort, formatFileSize } from '../utils/format';

interface MessagesPageProps {
  portalRole: UserRole;
}

export function MessagesPage({ portalRole }: MessagesPageProps) {
  const { conversationId } = useParams<{ conversationId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const directParam = searchParams.get('direct');
  const [chatMode, setChatMode] = useState<'direct' | 'projects'>(
    directParam ? 'direct' : conversationId ? 'projects' : 'direct',
  );
  const { user, session } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (directParam) {
      setChatMode('direct');
    } else if (conversationId) {
      setChatMode('projects');
    }
  }, [conversationId, directParam]);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [authorizedProjects, setAuthorizedProjects] = useState<Project[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [search, setSearch] = useState('');
  const [listError, setListError] = useState<string | null>(null);

  const [detail, setDetail] = useState<ConversationDetailResponse | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [oldestTimestamp, setOldestTimestamp] = useState<string | null>(null);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const [draft, setDraft] = useState('');
  const [stagedAttachments, setStagedAttachments] = useState<UploadedChatAttachmentDraft[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);

  const [realtimeStatus, setRealtimeStatus] = useState<'connecting' | 'live' | 'reconnecting' | 'offline'>('offline');
  const [showNewThreadPicker, setShowNewThreadPicker] = useState(false);
  const [creatingThread, setCreatingThread] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const basePath = portalRole === 'client' ? '/client/messages' : '/freelancer/messages';

  const loadConversationList = useCallback(async () => {
    if (!session?.access_token) return;
    setListError(null);
    try {
      const [convData, projectData] = await Promise.all([
        fetchConversations(session.access_token),
        portalRole === 'client'
          ? fetchProjects(session.access_token)
          : exploreFreelancerProjects(session.access_token, { myWorkOnly: true }).then((rows) =>
              rows.filter((r) => r.invitation_status === 'accepted'),
            ),
      ]);
      setConversations(convData);
      setAuthorizedProjects(projectData);
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Unable to load conversations.');
    } finally {
      setLoadingList(false);
    }
  }, [portalRole, session?.access_token]);

  useEffect(() => {
    void loadConversationList();
  }, [loadConversationList]);

  const acknowledgeActiveRead = useCallback(
    async (convId: string, latestMsgId?: string) => {
      if (!session?.access_token) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      try {
        await markConversationRead(session.access_token, convId, 'read', latestMsgId);
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, unread_count: 0 } : c)),
        );
      } catch {
        // retry on next explicit action
      }
    },
    [session?.access_token],
  );

  const loadActiveConversation = useCallback(
    async (convId: string) => {
      if (!session?.access_token) return;
      setLoadingMessages(true);
      setChatError(null);
      try {
        const [detData, msgPage] = await Promise.all([
          fetchConversationDetail(session.access_token, convId),
          fetchConversationMessages(session.access_token, convId, { limit: 40 }),
        ]);
        setDetail(detData);
        setMessages(msgPage.messages);
        setHasMore(msgPage.has_more);
        setOldestTimestamp(msgPage.oldest_timestamp);

        const lastMsg = msgPage.messages[msgPage.messages.length - 1];
        await acknowledgeActiveRead(convId, lastMsg?.id);
        window.setTimeout(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }, 60);
      } catch (err) {
        setDetail(null);
        setMessages([]);
        setChatError(err instanceof Error ? err.message : 'Unable to open this conversation.');
      } finally {
        setLoadingMessages(false);
      }
    },
    [acknowledgeActiveRead, session?.access_token],
  );

  useEffect(() => {
    if (!conversationId) {
      setDetail(null);
      setMessages([]);
      setHasMore(false);
      setOldestTimestamp(null);
      return;
    }
    void loadActiveConversation(conversationId);
  }, [conversationId, loadActiveConversation]);

  // Mark active conversation read when tab returns to visible focus
  useEffect(() => {
    if (!conversationId) return;
    const onFocus = () => {
      const lastMsg = messages[messages.length - 1];
      void acknowledgeActiveRead(conversationId, lastMsg?.id);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [acknowledgeActiveRead, conversationId, messages]);

  // Supabase Realtime subscription for the active conversation (messages + read states)
  useEffect(() => {
    const sb = supabase;
    if (!sb || !conversationId || !session?.access_token) {
      setRealtimeStatus('offline');
      return;
    }

    setRealtimeStatus('connecting');
    const channel = sb
      .channel(`twinbridge-chat-${conversationId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const raw = payload.new as ChatMessage | undefined;
          if (!raw?.id) return;

          if (raw.message_type === 'file') {
            // Hydrate message_attachments + signed URL cleanly via authenticated API
            void fetchConversationMessages(session.access_token, conversationId, { limit: 15 })
              .then((page) => {
                setMessages((prev) => mergeUniqueMessagesChronological(prev, page.messages));
              })
              .catch(() => {
                setMessages((prev) => mergeUniqueMessagesChronological(prev, [raw]));
              });
          } else {
            const matchedParticipant = detail?.participants.find((p) => p.user_id === raw.sender_id);
            const enriched: ChatMessage = {
              ...raw,
              sender_username: matchedParticipant?.username ?? raw.sender_username,
              sender_full_name: matchedParticipant?.full_name ?? raw.sender_full_name,
              attachments: raw.attachments || [],
            };
            setMessages((prev) => mergeUniqueMessagesChronological(prev, [enriched]));
          }

          if (raw.sender_id !== user?.id) {
            void acknowledgeActiveRead(conversationId, raw.id);
          }
          void loadConversationList();
          window.setTimeout(() => {
            messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
          }, 50);
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'conversation_read_states',
          filter: `conversation_id=eq.${conversationId}`,
        },
        () => {
          void fetchConversationDetail(session.access_token, conversationId)
            .then((updatedDet) => setDetail(updatedDet))
            .catch(() => {
              // ignore transient read-state refresh errors
            });
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setRealtimeStatus('live');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setRealtimeStatus('reconnecting');
        } else if (status === 'CLOSED') {
          setRealtimeStatus('offline');
        }
      });

    return () => {
      void sb.removeChannel(channel);
    };
  }, [acknowledgeActiveRead, conversationId, detail?.participants, loadConversationList, session?.access_token, user?.id]);

  // Background list refresh when new messages land in any authorized conversation
  useEffect(() => {
    const sb = supabase;
    if (!sb || !session?.access_token) return;

    const listChannel = sb
      .channel(`twinbridge-conv-list-${user?.id || 'anon'}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        () => {
          void loadConversationList();
        },
      )
      .subscribe();

    return () => {
      void sb.removeChannel(listChannel);
    };
  }, [loadConversationList, session?.access_token, user?.id]);

  const handleLoadOlder = async () => {
    if (!session?.access_token || !conversationId || !oldestTimestamp || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const older = await fetchConversationMessages(session.access_token, conversationId, {
        limit: 40,
        before: oldestTimestamp,
      });
      setMessages((prev) => mergeUniqueMessagesChronological(older.messages, prev));
      setHasMore(older.has_more);
      setOldestTimestamp(older.oldest_timestamp);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to load older messages.');
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleStartProjectConversation = async (projectId: string) => {
    if (!session?.access_token || creatingThread) return;
    setCreatingThread(true);
    setListError(null);
    try {
      const res = await createOrGetProjectConversation(session.access_token, projectId);
      setShowNewThreadPicker(false);
      await loadConversationList();
      navigate(`${basePath}/${res.conversation.id}`);
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Unable to start conversation for this project.');
    } finally {
      setCreatingThread(false);
    }
  };

  const handleAttachmentSelect = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !session?.access_token || !conversationId) return;

    const validationError = validateChatAttachmentFile(file);
    if (validationError) {
      setChatError(validationError);
      return;
    }

    setChatError(null);
    setUploadingAttachment(true);
    try {
      const uploaded = await uploadConversationAttachment(session.access_token, conversationId, file);
      setStagedAttachments((prev) => [...prev, uploaded]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to upload attachment.');
    } finally {
      setUploadingAttachment(false);
    }
  };

  const submitMessage = async () => {
    if (!session?.access_token || !conversationId || sendingRef.current) return;

    const validationError = validateChatMessageDraft(draft, stagedAttachments.length > 0);
    if (validationError) {
      setChatError(validationError);
      return;
    }

    const contentToSend = draft.trim() || `Shared ${stagedAttachments.length} attachment(s)`;
    const attachmentsToSend = stagedAttachments.map((a) => ({
      file_name: a.file_name,
      file_url: a.file_url,
      file_type: a.file_type,
      file_size: a.file_size,
    }));

    sendingRef.current = true;
    setSending(true);
    setChatError(null);
    try {
      const sent = await sendConversationMessage(session.access_token, conversationId, {
        content: contentToSend,
        message_type: attachmentsToSend.length > 0 ? 'file' : 'text',
        attachments: attachmentsToSend,
      });
      setMessages((prev) => mergeUniqueMessagesChronological(prev, [sent]));
      setDraft('');
      setStagedAttachments([]);
      void loadConversationList();
      window.setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 40);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to send message. Please try again.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitMessage();
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitMessage();
    }
  };

  const handleOpenAttachment = async (attachmentId: string, fallbackUrl?: string | null) => {
    if (!session?.access_token || !conversationId) return;
    try {
      const signed = await fetchConversationAttachmentUrl(session.access_token, conversationId, attachmentId);
      window.open(signed.signed_url, '_blank', 'noopener,noreferrer');
    } catch {
      if (fallbackUrl) {
        window.open(fallbackUrl, '_blank', 'noopener,noreferrer');
      } else {
        setChatError('Unable to authorize attachment download URL.');
      }
    }
  };

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => {
      const title = c.project?.project_title || c.title || '';
      const names = c.participants.map((p) => `${p.full_name || ''} ${p.username || ''}`).join(' ');
      return `${title} ${names}`.toLowerCase().includes(q);
    });
  }, [conversations, search]);

  const existingProjectIds = new Set(conversations.map((c) => c.project_id));
  const projectsWithoutChat = authorizedProjects.filter((p) => !existingProjectIds.has(p.id));

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] w-full flex-col overflow-hidden bg-slate-50 dark:bg-[#050505]">
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 py-2 sm:px-6 dark:border-[#242424] dark:bg-[#0A0A0A]">
        <div className="flex items-center gap-3">
          <Link
            to={portalRole === 'client' ? '/client/dashboard' : '/freelancer/work'}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-zinc-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </Link>
          <div>
            <h1 className="text-sm font-bold text-slate-900 dark:text-white">Direct Messages</h1>
            <p className="hidden text-[11px] text-slate-500 sm:block dark:text-zinc-400">
              {chatMode === 'direct'
                ? 'Private 1:1 conversations with any client or freelancer'
                : 'Project-based conversations with authorized collaborators'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-semibold dark:border-[#242424] dark:bg-[#151515]">
            <button
              type="button"
              onClick={() => setChatMode('direct')}
              className={`rounded-lg px-2.5 py-1 transition ${
                chatMode === 'direct'
                  ? 'tb-hero-gradient text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              Direct
            </button>
            <button
              type="button"
              onClick={() => setChatMode('projects')}
              className={`rounded-lg px-2.5 py-1 transition ${
                chatMode === 'projects'
                  ? 'tb-hero-gradient text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              Project Chats
            </button>
          </div>
          <Link
            to={portalRole === 'client' ? '/client/ai-twin' : '/freelancer/ai-assistant'}
            className="hidden rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#00C8F5] hover:border-[#00C8F5] sm:inline-block dark:border-[#242424] dark:bg-[#151515]"
          >
            My Personal AI Clone
          </Link>
        </div>
      </div>

      {chatMode === 'direct' ? (
        <div className="flex min-h-0 w-full flex-1 p-3 sm:p-4">
          <DirectUserChatPanel
            initialConversationId={directParam}
            onSelectConversation={(id) => {
              setSearchParams({ direct: id }, { replace: true });
            }}
          />
        </div>
      ) : (
      <div className="grid min-h-0 w-full flex-1 overflow-hidden bg-white md:grid-cols-12 dark:bg-[#0A0A0A]">
        {/* Conversation List Column */}
        <section
          className={`${
            conversationId ? 'hidden md:flex' : 'flex'
          } min-h-0 flex-col overflow-hidden border-b border-slate-200 md:col-span-4 md:border-b-0 md:border-r lg:col-span-3 dark:border-[#242424]`}
        >
          <div className="space-y-3 border-b border-sky-100 p-4 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#0B1F3A] dark:text-white">Conversations</h2>
              <div className="flex items-center gap-1.5">
                {projectsWithoutChat.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowNewThreadPicker((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-2.5 py-1.5 text-[11px] font-semibold text-white"
                  >
                    <Plus className="h-3 w-3" /> Start Chat
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void loadConversationList()}
                  aria-label="Refresh conversations"
                  className="rounded-lg border border-sky-200 p-1.5 text-slate-600 hover:bg-sky-50 dark:border-slate-700 dark:text-slate-300"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {showNewThreadPicker && (
              <div className="space-y-2 rounded-xl border border-violet-200 bg-violet-50/70 p-3 dark:border-violet-900/60 dark:bg-violet-950/30">
                <p className="text-[11px] font-semibold text-violet-900 dark:text-violet-200">
                  Select an authorized project:
                </p>
                <div className="max-h-40 space-y-1.5 overflow-y-auto">
                  {projectsWithoutChat.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      disabled={creatingThread}
                      onClick={() => void handleStartProjectConversation(p.id)}
                      className="flex w-full items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-left text-xs font-medium text-[#0B1F3A] shadow-xs hover:bg-sky-50 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <span className="truncate">{p.project_title}</span>
                      <span className="ml-2 text-[10px] text-blue-600 dark:text-sky-400">Open</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search project or collaborator..."
                className="w-full rounded-xl border border-sky-200 bg-sky-50/30 py-2 pl-8 pr-3 text-xs text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
              />
            </div>

            {listError && (
              <p className="rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                {listError}
              </p>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2">
            {loadingList ? (
              <div className="flex items-center justify-center py-12 text-xs text-slate-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading conversations...
              </div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                <MessageSquare className="mx-auto h-7 w-7 text-blue-500/70" />
                <p className="mt-2 font-semibold text-[#0B1F3A] dark:text-white">No conversations yet</p>
                <p className="mt-1">
                  Open any project workspace or click <strong>Start Chat</strong> above to message authorized project members.
                </p>
              </div>
            ) : (
              <ul className="space-y-1.5">
                {filteredConversations.map((c) => {
                  const isActive = c.id === conversationId;
                  const counterparts = c.participants.filter((p) => p.user_id !== user?.id);
                  return (
                    <li key={c.id}>
                      <Link
                        to={`${basePath}/${c.id}`}
                        className={`block rounded-2xl border p-3.5 transition ${
                          isActive
                            ? 'border-blue-500 bg-sky-50/90 dark:border-sky-500 dark:bg-slate-800/90'
                            : 'border-transparent hover:bg-sky-50/50 dark:hover:bg-slate-900/60'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="truncate text-xs font-bold text-[#0B1F3A] dark:text-white">
                            {c.project?.project_title || c.title || 'Project Chat'}
                          </h3>
                          {c.unread_count > 0 && (
                            <span className="shrink-0 rounded-full bg-violet-600 px-2 py-0.5 text-[10px] font-bold text-white">
                              {c.unread_count}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {counterparts.length > 0
                            ? counterparts
                                .map((p) => `${p.full_name || p.role} (${p.username ? `@${p.username}` : p.role})`)
                                .join(', ')
                            : 'Project Owner'}
                        </p>
                        {c.last_message && (
                          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                            <span className="truncate text-slate-600 dark:text-slate-300">
                              {c.last_message.content}
                            </span>
                            <span className="shrink-0 text-[10px] text-slate-400">
                              {formatMessageTime(c.last_message.created_at)}
                            </span>
                          </div>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Active Conversation Thread */}
        <section
          className={`${
            conversationId ? 'flex' : 'hidden md:flex'
          } min-h-0 flex-col overflow-hidden md:col-span-8 lg:col-span-9`}
        >
          {!conversationId ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-100 text-blue-700 dark:bg-slate-800 dark:text-sky-300">
                <MessageSquare className="h-7 w-7" />
              </div>
              <h2 className="mt-4 text-base font-bold text-[#0B1F3A] dark:text-white">
                Select a project conversation
              </h2>
              <p className="mt-1.5 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                Messages are encrypted in transit and protected by Supabase Row Level Security so only authorized project members can read or post.
              </p>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-100 px-5 py-3.5 dark:border-slate-800">
                <div className="flex items-center gap-3">
                  <Link
                    to={basePath}
                    aria-label="Back to conversation list"
                    className="rounded-lg border border-sky-200 p-1.5 text-slate-600 md:hidden dark:border-slate-700 dark:text-slate-300"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </Link>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold text-[#0B1F3A] dark:text-white">
                        {detail?.project?.project_title || detail?.conversation.title || 'Project Chat'}
                      </h2>
                      {detail?.project && (
                        <Link
                          to={
                            portalRole === 'client'
                              ? `/client/projects/${detail.project.id}`
                              : '/freelancer/work'
                          }
                          className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700 hover:underline dark:bg-slate-800 dark:text-sky-300"
                        >
                          Project Brief <ExternalLink className="h-2.5 w-2.5" />
                        </Link>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {detail?.participants
                        .map((p) => `${p.full_name || p.role} (${p.role}${p.username ? ` • @${p.username}` : ''})`)
                        .join(' • ')}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                      realtimeStatus === 'live'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : realtimeStatus === 'reconnecting' || realtimeStatus === 'connecting'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {realtimeStatus === 'live' ? (
                      <Wifi className="h-3 w-3" />
                    ) : (
                      <WifiOff className="h-3 w-3" />
                    )}
                    {realtimeStatus === 'live'
                      ? 'Realtime Live'
                      : realtimeStatus === 'reconnecting'
                        ? 'Reconnecting'
                        : realtimeStatus === 'connecting'
                          ? 'Connecting'
                          : 'Polling Mode'}
                  </span>
                </div>
              </div>

              {chatError && (
                <div
                  role="alert"
                  className="mx-5 mt-3 flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
                >
                  <span className="flex items-center gap-1.5">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    {chatError}
                  </span>
                  <button type="button" onClick={() => setChatError(null)} aria-label="Dismiss error">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Message History */}
              <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
                {hasMore && (
                  <div className="text-center">
                    <button
                      type="button"
                      disabled={loadingOlder}
                      onClick={() => void handleLoadOlder()}
                      className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-1.5 text-xs font-semibold text-[#0F294A] hover:bg-sky-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200"
                    >
                      {loadingOlder ? 'Loading older messages...' : 'Load older messages'}
                    </button>
                  </div>
                )}

                {loadingMessages ? (
                  <div className="flex items-center justify-center py-16 text-xs text-slate-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading message history...
                  </div>
                ) : messages.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-sky-200 bg-sky-50/40 p-8 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-400">
                    No messages yet in this project conversation. Send the first message below.
                  </div>
                ) : (
                  messages.map((msg, idx) => {
                    const prev = idx > 0 ? messages[idx - 1] : undefined;
                    const grouped = shouldGroupWithPrevious(prev, msg);
                    const isOwn = Boolean(user?.id && msg.sender_id === user.id);

                    if (msg.sender_type === 'system') {
                      return (
                        <div key={msg.id} className="py-1 text-center">
                          <span className="inline-block rounded-full bg-slate-100 px-3 py-1 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {msg.content} • {formatMessageTime(msg.created_at)}
                          </span>
                        </div>
                      );
                    }

                    const receipt = isOwn
                      ? computeMessageDeliveryStatus(msg, detail?.read_states || [], user?.id || '')
                      : undefined;

                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'} ${grouped ? 'mt-0.5' : 'mt-3'}`}
                      >
                        {!grouped && (
                          <div className="mb-1 flex items-center gap-2 text-[11px]">
                            <span className="font-semibold text-[#0B1F3A] dark:text-slate-200">
                              {isOwn ? 'You' : msg.sender_full_name || msg.sender_username || msg.sender_type}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${
                                msg.sender_type === 'client'
                                  ? 'bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300'
                                  : 'bg-sky-100 text-blue-700 dark:bg-sky-950/60 dark:text-sky-300'
                              }`}
                            >
                              {msg.sender_type}
                            </span>
                            {msg.sender_username && !isOwn && (
                              <span className="font-mono text-[10px] text-slate-400">@{msg.sender_username}</span>
                            )}
                          </div>
                        )}

                        <div
                          className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed shadow-xs sm:max-w-[70%] ${
                            isOwn
                              ? 'tb-hero-gradient text-white'
                              : 'border border-slate-200 bg-slate-100 text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-slate-100'
                          }`}
                        >
                          <p className="whitespace-pre-wrap break-words">{msg.content}</p>

                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="mt-2.5 space-y-2">
                              {msg.attachments.map((att) => (
                                <div
                                  key={att.id}
                                  className={`flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-[11px] ${
                                    isOwn
                                      ? 'bg-white/15 text-white'
                                      : 'border border-sky-200 bg-white text-[#0B1F3A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                                  }`}
                                >
                                  <div className="flex min-w-0 items-center gap-2">
                                    <FileText className="h-4 w-4 shrink-0" />
                                    <div className="min-w-0">
                                      <p className="truncate font-semibold">{att.file_name}</p>
                                      <p className="truncate text-[10px] opacity-80">
                                        {att.file_type} • {formatFileSize(att.file_size)} • {formatDateShort(att.created_at)}
                                      </p>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenAttachment(att.id, att.signed_url)}
                                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-black/15 px-2.5 py-1 text-[10px] font-semibold hover:bg-black/25"
                                  >
                                    <Download className="h-3 w-3" /> Open
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}

                          <div
                            className={`mt-1.5 flex items-center justify-end gap-1.5 text-[10px] ${
                              isOwn ? 'text-sky-100/85' : 'text-slate-400'
                            }`}
                          >
                            <span>{formatMessageTime(msg.created_at)}</span>
                            {isOwn && receipt === 'sent' && <Check className="h-3 w-3" aria-label="Sent" />}
                            {isOwn && receipt === 'delivered' && (
                              <CheckCheck className="h-3 w-3 opacity-80" aria-label="Delivered" />
                            )}
                            {isOwn && receipt === 'read' && (
                              <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-200">
                                <CheckCheck className="h-3 w-3" aria-label="Read" />
                                Read
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Message Composer */}
              <form
                onSubmit={handleFormSubmit}
                className="space-y-2.5 border-t border-sky-100 bg-sky-50/30 p-4 dark:border-slate-800 dark:bg-slate-900/40"
              >
                {stagedAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {stagedAttachments.map((att, idx) => (
                      <span
                        key={`${att.file_url}-${idx}`}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-white px-2.5 py-1 text-[11px] font-medium text-[#0B1F3A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <FileText className="h-3 w-3 text-blue-600 dark:text-sky-300" />
                        <span className="max-w-[160px] truncate">{att.file_name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setStagedAttachments((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label={`Remove ${att.file_name}`}
                          className="text-slate-400 hover:text-rose-600"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex items-end gap-2">
                  <label className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-sky-200 bg-white text-[#0F294A] transition hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200">
                    {uploadingAttachment ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Paperclip className="h-4 w-4" />
                    )}
                    <input
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.txt,.csv,.md,.json,.zip,.doc,.docx,.xlsx"
                      onChange={(e) => void handleAttachmentSelect(e)}
                      disabled={uploadingAttachment || sending}
                      className="hidden"
                    />
                  </label>

                  <textarea
                    rows={1}
                    maxLength={5000}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    placeholder="Write a message to your project collaborator... (Enter to send)"
                    className="max-h-32 min-h-[40px] flex-1 resize-y rounded-xl border border-sky-200 bg-white px-3.5 py-2.5 text-xs text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />

                  <button
                    type="submit"
                    disabled={sending || uploadingAttachment || (!draft.trim() && stagedAttachments.length === 0)}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-4 text-xs font-semibold text-white shadow-sm transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    <span className="hidden sm:inline">Send</span>
                  </button>
                </div>

                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>Private project-attachments (max 25 MB; documents & images only)</span>
                  <span>{draft.length}/5000</span>
                </div>
              </form>
            </>
          )}
        </section>
      </div>
      )}
    </div>
  );
}
