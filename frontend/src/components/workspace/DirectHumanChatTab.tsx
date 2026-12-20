import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  Check,
  CheckCheck,
  ChevronDown,
  Download,
  FileText,
  Loader2,
  Paperclip,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import {
  createOrGetProjectConversation,
  fetchConversationAttachmentUrl,
  fetchConversationDetail,
  fetchConversationMessages,
  markConversationRead,
  sendConversationMessage,
  uploadConversationAttachment,
} from '../../services/api';
import type {
  ChatAttachment,
  ChatMessage,
  ConversationReadState,
  UploadedChatAttachmentDraft,
} from '../../types/chat';
import type { ConnectedFreelancerItem } from '../../types/clientWorkspace';
import {
  computeMessageDeliveryStatus,
  formatMessageTime,
  mergeUniqueMessagesChronological,
  shouldGroupWithPrevious,
  validateChatAttachmentFile,
  validateChatMessageDraft,
} from '../../utils/chat';

interface DirectHumanChatTabProps {
  freelancer: ConnectedFreelancerItem;
  onConversationReady?: (conversationId: string) => void;
}

interface FailedDraftPayload {
  id: string;
  content: string;
  attachments: UploadedChatAttachmentDraft[];
  error: string;
}

export function DirectHumanChatTab({
  freelancer,
  onConversationReady,
}: DirectHumanChatTabProps) {
  const { session, user, profile } = useAuth();
  const accessToken = session?.access_token || '';
  const currentUserId = user?.id || '';

  const [conversationId, setConversationId] = useState<string | null>(freelancer.conversation_id);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [readStates, setReadStates] = useState<ConversationReadState[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [oldestTimestamp, setOldestTimestamp] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const [draft, setDraft] = useState('');
  const [stagedAttachments, setStagedAttachments] = useState<UploadedChatAttachmentDraft[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [failedDraft, setFailedDraft] = useState<FailedDraftPayload | null>(null);

  const [isOtherOnline, setIsOtherOnline] = useState(false);
  const [isOtherTyping, setIsOtherTyping] = useState(false);
  const [firstUnreadMessageId, setFirstUnreadMessageId] = useState<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const channelRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const lastTypingEmitRef = useRef<number>(0);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    bottomRef.current?.scrollIntoView({ behavior });
  }, []);

  const loadChat = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError('');
    try {
      let cid = freelancer.conversation_id;
      if (!cid) {
        const created = await createOrGetProjectConversation(
          accessToken,
          freelancer.project_id,
          freelancer.project_title,
        );
        cid = created.conversation.id;
      }
      setConversationId(cid);
      onConversationReady?.(cid);

      const [detail, page] = await Promise.all([
        fetchConversationDetail(accessToken, cid),
        fetchConversationMessages(accessToken, cid, { limit: 50 }),
      ]);

      const fetchedMessages = page.messages || [];
      const states = page.read_states || detail.read_states || [];
      setMessages(fetchedMessages);
      setReadStates(states);
      setHasMore(Boolean(page.has_more));
      setOldestTimestamp(page.oldest_timestamp || null);

      const ownRead = states.find((rs) => rs.user_id === currentUserId);
      const lastReadMs = ownRead?.last_read_at ? new Date(ownRead.last_read_at).getTime() : 0;
      const firstUnread = fetchedMessages.find(
        (m) =>
          m.sender_id !== currentUserId &&
          lastReadMs > 0 &&
          new Date(m.created_at).getTime() > lastReadMs,
      );
      setFirstUnreadMessageId(firstUnread?.id || null);

      const lastMsg = fetchedMessages[fetchedMessages.length - 1];
      if (lastMsg && lastMsg.sender_id !== currentUserId) {
        void markConversationRead(accessToken, cid, 'read', lastMsg.id).catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load direct chat.');
    } finally {
      setLoading(false);
    }
  }, [
    accessToken,
    currentUserId,
    freelancer.conversation_id,
    freelancer.project_id,
    freelancer.project_title,
    onConversationReady,
  ]);

  useEffect(() => {
    void loadChat();
  }, [loadChat]);

  useEffect(() => {
    if (!loading) {
      scrollToBottom('auto');
    }
  }, [loading, scrollToBottom]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 180) {
      scrollToBottom('smooth');
    }
  }, [messages.length, isOtherTyping, scrollToBottom]);

  const handleLoadOlder = async () => {
    if (!accessToken || !conversationId || !oldestTimestamp || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await fetchConversationMessages(accessToken, conversationId, {
        limit: 50,
        before: oldestTimestamp,
      });
      setMessages((prev) => mergeUniqueMessagesChronological(page.messages || [], prev));
      setHasMore(Boolean(page.has_more));
      setOldestTimestamp(page.oldest_timestamp || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load older messages.');
    } finally {
      setLoadingOlder(false);
    }
  };

  useEffect(() => {
    const sb = supabase;
    if (!sb || !conversationId || !accessToken || !currentUserId) return;

    const channel = sb
      .channel(`workspace-human-${conversationId}`, {
        config: {
          presence: { key: currentUserId },
          broadcast: { self: false },
        },
      })
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const incoming = payload.new as ChatMessage;
          setMessages((prev) => mergeUniqueMessagesChronological(prev, [incoming]));
          if (incoming.sender_id !== currentUserId) {
            setIsOtherTyping(false);
            void markConversationRead(accessToken, conversationId, 'read', incoming.id).catch(() => {});
          }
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
        (payload) => {
          const rs = payload.new as ConversationReadState | undefined;
          if (!rs?.user_id) return;
          setReadStates((prev) => {
            const others = prev.filter((item) => item.user_id !== rs.user_id);
            return [...others, rs];
          });
        },
      )
      .on('broadcast', { event: 'typing' }, (payload) => {
        const senderId = String((payload.payload as { user_id?: string })?.user_id || '');
        if (!senderId || senderId === currentUserId) return;
        setIsOtherTyping(true);
        if (typingTimeoutRef.current) {
          window.clearTimeout(typingTimeoutRef.current);
        }
        typingTimeoutRef.current = window.setTimeout(() => {
          setIsOtherTyping(false);
        }, 3000);
      })
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState();
        const presentKeys = Object.keys(state);
        setIsOtherOnline(presentKeys.includes(freelancer.freelancer_id));
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void channel.track({ user_id: currentUserId, online_at: new Date().toISOString() });
        }
      });

    channelRef.current = channel;

    return () => {
      channelRef.current = null;
      if (typingTimeoutRef.current) {
        window.clearTimeout(typingTimeoutRef.current);
      }
      void sb.removeChannel(channel);
    };
  }, [accessToken, conversationId, currentUserId, freelancer.freelancer_id]);

  const emitTypingEvent = () => {
    const now = Date.now();
    if (now - lastTypingEmitRef.current < 1500) return;
    lastTypingEmitRef.current = now;
    void channelRef.current?.send({
      type: 'broadcast',
      event: 'typing',
      payload: { user_id: currentUserId },
    });
  };

  const unreadCount = useMemo(() => {
    if (!firstUnreadMessageId) return 0;
    const idx = messages.findIndex((m) => m.id === firstUnreadMessageId);
    return idx >= 0 ? messages.length - idx : 0;
  }, [firstUnreadMessageId, messages]);

  const executeSend = async (textToSend: string, attachmentsToSend: UploadedChatAttachmentDraft[]) => {
    if (!accessToken || !conversationId || sending) return;
    const validationErr = validateChatMessageDraft(textToSend, attachmentsToSend.length > 0);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setSending(true);
    setError('');
    setFailedDraft(null);
    setFirstUnreadMessageId(null);

    try {
      const sent = await sendConversationMessage(accessToken, conversationId, {
        content: textToSend.trim(),
        message_type: attachmentsToSend.length > 0 ? 'file' : 'text',
        attachments: attachmentsToSend,
      });
      setMessages((prev) => mergeUniqueMessagesChronological(prev, [sent]));
      setDraft('');
      setStagedAttachments([]);
      window.setTimeout(() => scrollToBottom('smooth'), 40);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send message.';
      setFailedDraft({
        id: `fail-${Date.now()}`,
        content: textToSend,
        attachments: attachmentsToSend,
        error: msg,
      });
    } finally {
      setSending(false);
    }
  };

  const handleSend = (e: FormEvent) => {
    e.preventDefault();
    void executeSend(draft, stagedAttachments);
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!sending && !uploadingAttachment && (draft.trim() || stagedAttachments.length > 0)) {
        void executeSend(draft, stagedAttachments);
      }
    }
  };

  const handleAttachmentSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !accessToken || !conversationId) return;

    const validationErr = validateChatAttachmentFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setUploadingAttachment(true);
    setError('');
    try {
      const uploaded = await uploadConversationAttachment(accessToken, conversationId, file);
      setStagedAttachments((prev) => [...prev, uploaded]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload attachment.');
    } finally {
      setUploadingAttachment(false);
    }
  };

  const handleDownloadAttachment = async (att: ChatAttachment) => {
    if (!accessToken || !conversationId) return;
    try {
      const res = await fetchConversationAttachmentUrl(accessToken, conversationId, att.id);
      window.open(res.signed_url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open attachment.');
    }
  };

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollToBottom(distanceFromBottom > 240);
  };

  const ownAvatarUrl = profile?.avatar_url || null;
  const ownName = profile?.full_name || 'You';

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-slate-50 dark:bg-[#050505]">
      {/* Presence / Conversation Meta Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white/80 px-4 py-2 text-xs text-slate-600 sm:px-6 dark:border-[#242424] dark:bg-[#0E0E0E] dark:text-zinc-400">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-zinc-200">
            <span
              className={`h-2 w-2 rounded-full ${
                isOtherOnline ? 'bg-emerald-500 shadow-[0_0_8px_#10b981]' : 'bg-slate-400 dark:bg-zinc-600'
              }`}
            />
            {isOtherOnline ? `${freelancer.full_name} is online` : `${freelancer.full_name} is offline`}
          </span>
          <span className="hidden text-slate-300 sm:inline dark:text-zinc-700">•</span>
          <span className="text-[11px] text-slate-500 dark:text-zinc-400">
            Direct encrypted project channel (Persistent in Supabase)
          </span>
          {unreadCount > 0 && (
            <span className="rounded-full bg-[#B85CFF]/15 px-2 py-0.5 text-[10px] font-semibold text-[#B85CFF]">
              {unreadCount} unread
            </span>
          )}
        </div>

        {conversationId && (
          <Link
            to={`/client/messages/${encodeURIComponent(conversationId)}`}
            className="text-[11px] font-semibold text-[#00C8F5] hover:underline"
          >
            Open in Full Inbox
          </Link>
        )}
      </div>

      {/* Scrollable Message History */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="chat-scroll-hidden min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-4 sm:px-6"
      >
        {hasMore && (
          <div className="flex justify-center pb-2">
            <button
              type="button"
              onClick={() => void handleLoadOlder()}
              disabled={loadingOlder}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-1.5 text-xs font-medium text-slate-600 hover:border-[#B85CFF] disabled:opacity-50 dark:border-[#242424] dark:bg-[#121212] dark:text-zinc-300"
            >
              {loadingOlder && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Load older messages
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex h-full min-h-[220px] items-center justify-center text-xs text-slate-500 dark:text-zinc-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading conversation history…
          </div>
        ) : error && messages.length === 0 ? (
          <div className="mx-auto my-8 max-w-md rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-center text-xs text-rose-600 dark:text-rose-300">
            <p>{error}</p>
            <button
              type="button"
              onClick={() => void loadChat()}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry loading chat
            </button>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-200 bg-white text-sm font-bold text-[#B85CFF] dark:border-[#242424] dark:bg-[#121212]">
              {freelancer.full_name.slice(0, 2).toUpperCase()}
            </div>
            <p className="text-sm font-semibold text-slate-800 dark:text-white">
              Start chatting with {freelancer.full_name}
            </p>
            <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-zinc-400">
              Discuss project scope, milestones, or deliverables directly. Messages are saved permanently.
            </p>
          </div>
        ) : (
          messages.map((m, idx) => {
            const isOwn = m.sender_id === currentUserId;
            const grouped = shouldGroupWithPrevious(messages[idx - 1], m);
            const delivery = isOwn ? computeMessageDeliveryStatus(m, readStates, currentUserId) : null;
            const avatarUrl = isOwn ? ownAvatarUrl : m.sender_avatar_url || freelancer.avatar_url;
            const displayName = isOwn
              ? ownName
              : m.sender_full_name || m.sender_username || freelancer.full_name;
            const showUnreadDivider = firstUnreadMessageId === m.id;

            return (
              <div key={m.id}>
                {showUnreadDivider && (
                  <div className="my-3 flex items-center gap-3">
                    <div className="h-px flex-1 bg-[#B85CFF]/40" />
                    <span className="rounded-full bg-[#B85CFF]/15 px-3 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#B85CFF]">
                      Unread messages
                    </span>
                    <div className="h-px flex-1 bg-[#B85CFF]/40" />
                  </div>
                )}

                <div className={`flex items-end gap-2.5 ${isOwn ? 'justify-end' : 'justify-start'} ${grouped ? 'mt-0.5' : 'mt-3'}`}>
                  {!isOwn && (
                    <div className="w-8 shrink-0">
                      {!grouped ? (
                        avatarUrl ? (
                          <img
                            src={avatarUrl}
                            alt={displayName}
                            className="h-8 w-8 rounded-full object-cover"
                          />
                        ) : (
                          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#00C8F5] to-[#B85CFF] text-[10px] font-bold text-white">
                            {displayName.slice(0, 2).toUpperCase()}
                          </div>
                        )
                      ) : null}
                    </div>
                  )}

                  <div
                    className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm shadow-sm sm:max-w-[70%] ${
                      isOwn
                        ? 'rounded-br-md bg-gradient-to-r from-[#B85CFF] to-[#EC45F5] text-white'
                        : 'rounded-bl-md border border-slate-200 bg-white text-slate-900 dark:border-[#242424] dark:bg-[#141414] dark:text-zinc-100'
                    }`}
                  >
                    {!grouped && (
                      <p
                        className={`mb-1 text-[11px] font-semibold ${
                          isOwn ? 'text-white/85' : 'text-[#00C8F5]'
                        }`}
                      >
                        {isOwn ? 'You' : displayName}
                      </p>
                    )}

                    {m.content && (
                      <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">
                        {m.content}
                      </p>
                    )}

                    {m.attachments && m.attachments.length > 0 && (
                      <div className="mt-2 space-y-1.5">
                        {m.attachments.map((att) => (
                          <button
                            key={att.id}
                            type="button"
                            onClick={() => void handleDownloadAttachment(att)}
                            className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-left text-xs transition ${
                              isOwn
                                ? 'border-white/25 bg-white/15 text-white hover:bg-white/20'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-[#B85CFF] dark:border-[#2A2A2A] dark:bg-[#1C1C1C] dark:text-zinc-200'
                            }`}
                          >
                            <span className="inline-flex min-w-0 items-center gap-1.5">
                              <FileText className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{att.file_name}</span>
                            </span>
                            <Download className="h-3.5 w-3.5 shrink-0 opacity-80" />
                          </button>
                        ))}
                      </div>
                    )}

                    <div
                      className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                        isOwn ? 'text-white/80' : 'text-slate-400 dark:text-zinc-500'
                      }`}
                    >
                      <span>{formatMessageTime(m.created_at)}</span>
                      {isOwn && delivery && (
                        <span
                          title={`Status: ${delivery}`}
                          aria-label={`Message ${delivery}`}
                          className="inline-flex items-center"
                        >
                          {delivery === 'read' ? (
                            <CheckCheck className="h-3.5 w-3.5 text-cyan-200" />
                          ) : delivery === 'delivered' ? (
                            <CheckCheck className="h-3.5 w-3.5 text-white/75" />
                          ) : (
                            <Check className="h-3.5 w-3.5 text-white/75" />
                          )}
                        </span>
                      )}
                    </div>
                  </div>

                  {isOwn && (
                    <div className="w-8 shrink-0">
                      {!grouped ? (
                        avatarUrl ? (
                          <img
                            src={avatarUrl}
                            alt={ownName}
                            className="h-8 w-8 rounded-full object-cover"
                          />
                        ) : (
                          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#B85CFF] to-[#EC45F5] text-[10px] font-bold text-white">
                            {ownName.slice(0, 2).toUpperCase()}
                          </div>
                        )
                      ) : null}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {isOtherTyping && (
          <div className="flex items-center gap-2 pt-2 text-xs text-slate-500 dark:text-zinc-400">
            <span className="inline-flex gap-1 rounded-2xl border border-slate-200 bg-white px-3 py-2 dark:border-[#242424] dark:bg-[#141414]">
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#B85CFF]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#B85CFF] [animation-delay:150ms]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#B85CFF] [animation-delay:300ms]" />
            </span>
            <span>{freelancer.full_name} is typing…</span>
          </div>
        )}

        {failedDraft && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-200">
            <span className="inline-flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              Failed to send: {failedDraft.error}
            </span>
            <button
              type="button"
              onClick={() => void executeSend(failedDraft.content, failedDraft.attachments)}
              className="inline-flex items-center gap-1 rounded-xl bg-rose-500 px-3 py-1 text-xs font-semibold text-white"
            >
              <RefreshCw className="h-3 w-3" /> Retry
            </button>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {showScrollToBottom && (
        <button
          type="button"
          onClick={() => scrollToBottom('smooth')}
          className="absolute bottom-24 right-6 inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white/95 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-lg backdrop-blur hover:border-[#B85CFF] dark:border-[#2A2A2A] dark:bg-[#151515]/95 dark:text-zinc-200"
        >
          <ChevronDown className="h-3.5 w-3.5 text-[#B85CFF]" /> Latest
        </button>
      )}

      {/* Fixed Bottom Multiline Composer */}
      <form
        onSubmit={handleSend}
        className="shrink-0 space-y-2 border-t border-slate-200 bg-white px-4 py-3 sm:px-6 dark:border-[#242424] dark:bg-[#0A0A0A]"
      >
        {error && messages.length > 0 && (
          <div className="flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-600 dark:text-rose-300">
            <span>{error}</span>
            <button type="button" onClick={() => setError('')} aria-label="Dismiss error">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {stagedAttachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {stagedAttachments.map((att, idx) => (
              <span
                key={`${att.file_url}-${idx}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 dark:border-[#242424] dark:bg-[#151515] dark:text-zinc-200"
              >
                <FileText className="h-3.5 w-3.5 text-[#B85CFF]" />
                <span className="max-w-[180px] truncate">{att.file_name}</span>
                <button
                  type="button"
                  onClick={() =>
                    setStagedAttachments((prev) => prev.filter((_, i) => i !== idx))
                  }
                  aria-label={`Remove ${att.file_name}`}
                  className="text-slate-400 hover:text-rose-500"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2">
          <label
            title="Attach file"
            className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition hover:border-[#B85CFF] hover:text-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-zinc-300"
          >
            {uploadingAttachment ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Paperclip className="h-4 w-4" />
            )}
            <input
              type="file"
              accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.txt,.csv,.md,.json,.zip,.doc,.docx,.xlsx"
              onChange={(e) => void handleAttachmentSelect(e)}
              disabled={uploadingAttachment || sending || !conversationId}
              className="hidden"
            />
          </label>

          <textarea
            rows={1}
            maxLength={5000}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (e.target.value.trim()) emitTypingEvent();
            }}
            onKeyDown={handleComposerKeyDown}
            disabled={sending || !conversationId}
            placeholder={`Message ${freelancer.full_name}… (Enter to send, Shift+Enter for new line)`}
            className="max-h-36 min-h-[42px] flex-1 resize-y rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-[#B85CFF] focus:outline-none disabled:opacity-60 dark:border-[#242424] dark:bg-[#151515] dark:text-white dark:placeholder-zinc-500"
          />

          <button
            type="submit"
            disabled={
              sending ||
              uploadingAttachment ||
              !conversationId ||
              (!draft.trim() && stagedAttachments.length === 0)
            }
            className="tb-hero-gradient inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-white transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            <span>Send</span>
          </button>
        </div>
      </form>
    </div>
  );
}
