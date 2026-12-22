import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Loader2, MessageSquare, Plus, Search, Send, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  createOrGetDirectConversation,
  fetchDirectChatUsers,
  fetchDirectConversations,
  fetchDirectMessages,
  markDirectConversationRead,
  sendDirectMessage,
  type DirectChatUser,
  type DirectConversationSummary,
  type DirectMessageItem,
} from '../../services/api';

function getInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'TB'
  );
}

function formatTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  return sameDay
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

interface DirectUserChatPanelProps {
  initialConversationId?: string | null;
  onSelectConversation?: (id: string) => void;
}

export function DirectUserChatPanel({
  initialConversationId = null,
  onSelectConversation,
}: DirectUserChatPanelProps) {
  const { user, session } = useAuth();
  const accessToken = session?.access_token || '';

  const [conversations, setConversations] = useState<DirectConversationSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(initialConversationId);
  const [otherUser, setOtherUser] = useState<DirectChatUser | null>(null);
  const [messages, setMessages] = useState<DirectMessageItem[]>([]);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');

  const [loadingList, setLoadingList] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Start Chat picker state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [directoryUsers, setDirectoryUsers] = useState<DirectChatUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [startingUserId, setStartingUserId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialConversationId) {
      setActiveId(initialConversationId);
    }
  }, [initialConversationId]);

  const loadList = useCallback(async () => {
    if (!accessToken) return;
    setError(null);
    try {
      const res = await fetchDirectConversations(accessToken);
      setConversations(res.conversations || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load direct conversations.');
    } finally {
      setLoadingList(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadMessages = useCallback(
    async (convId: string) => {
      if (!accessToken) return;
      setLoadingMsgs(true);
      setError(null);
      try {
        const res = await fetchDirectMessages(accessToken, convId);
        setMessages(res.messages || []);
        if (res.other_user) setOtherUser(res.other_user);
        void markDirectConversationRead(accessToken, convId).catch(() => {});
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, unread_count: 0 } : c)),
        );
        window.setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load messages.');
      } finally {
        setLoadingMsgs(false);
      }
    },
    [accessToken],
  );

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      setOtherUser(null);
      return;
    }
    const found = conversations.find((c) => c.id === activeId);
    if (found?.other_user) setOtherUser(found.other_user);
    void loadMessages(activeId);
  }, [activeId, loadMessages]);

  const loadDirectory = useCallback(
    async (q: string) => {
      if (!accessToken) return;
      setLoadingUsers(true);
      try {
        const res = await fetchDirectChatUsers(accessToken, q, 30);
        setDirectoryUsers(res.users || []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load users.');
      } finally {
        setLoadingUsers(false);
      }
    },
    [accessToken],
  );

  useEffect(() => {
    if (!pickerOpen) return;
    const timer = window.setTimeout(() => void loadDirectory(userSearch), 200);
    return () => window.clearTimeout(timer);
  }, [loadDirectory, pickerOpen, userSearch]);

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => {
      const u = c.other_user;
      return `${u.full_name} ${u.username} ${c.last_message?.content || ''}`.toLowerCase().includes(q);
    });
  }, [conversations, search]);

  const handlePickUser = async (target: DirectChatUser) => {
    if (!accessToken || startingUserId) return;
    setStartingUserId(target.id);
    setError(null);
    try {
      const res = await createOrGetDirectConversation(accessToken, target.id);
      const conv = res.conversation;
      setPickerOpen(false);
      setUserSearch('');
      setOtherUser(conv.other_user || target);
      setActiveId(conv.id);
      onSelectConversation?.(conv.id);
      setConversations((prev) => {
        if (prev.some((c) => c.id === conv.id)) return prev;
        return [conv, ...prev];
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start direct chat.');
    } finally {
      setStartingUserId(null);
    }
  };

  const handleSend = async (e?: FormEvent) => {
    e?.preventDefault();
    const content = draft.trim();
    if (!content || !activeId || !accessToken || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await sendDirectMessage(accessToken, activeId, content);
      setDraft('');
      setMessages((prev) => [...prev, res.message]);
      setConversations((prev) =>
        [
          ...prev.map((c) =>
            c.id === activeId
              ? { ...c, last_message: res.message, last_message_at: res.message.created_at }
              : c,
          ),
        ].sort((a, b) => String(b.last_message_at || '').localeCompare(String(a.last_message_at || ''))),
      );
      window.setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 30);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-[#242424] dark:bg-[#0B0B0D] md:grid-cols-12">
      {/* Left Sidebar: Conversations */}
      <aside className="flex min-h-0 flex-col border-b border-slate-200 md:col-span-4 md:border-b-0 md:border-r dark:border-[#242424]">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 p-4 dark:border-[#242424]">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Conversations</h2>
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="tb-hero-gradient inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-semibold text-white transition hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" /> Start Chat
          </button>
        </div>

        <div className="p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search conversations…"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white dark:placeholder-zinc-500"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {loadingList ? (
            <div className="flex items-center justify-center py-10 text-xs text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading…
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-500 dark:text-zinc-400">
              No direct conversations yet. Click <strong>Start Chat</strong> to message any client or freelancer.
            </div>
          ) : (
            <div className="space-y-1">
              {filteredConversations.map((conv) => {
                const u = conv.other_user;
                const isSelected = conv.id === activeId;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => {
                      setActiveId(conv.id);
                      setOtherUser(u);
                      onSelectConversation?.(conv.id);
                    }}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                      isSelected
                        ? 'bg-[#B85CFF]/15 ring-1 ring-[#B85CFF]/40'
                        : 'hover:bg-slate-50 dark:hover:bg-[#141418]'
                    }`}
                  >
                    {u.avatar_url ? (
                      <img src={u.avatar_url} alt={u.full_name} className="h-10 w-10 shrink-0 rounded-full object-cover" />
                    ) : (
                      <div className="tb-hero-gradient flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white">
                        {getInitials(u.full_name || u.username)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                          {u.full_name}
                        </span>
                        <span className="shrink-0 text-[10px] text-slate-400">
                          {formatTime(conv.last_message_at)}
                        </span>
                      </div>
                      <p className="truncate text-[10px] text-[#00C8F5]">@{u.username}</p>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <span className="truncate text-[11px] text-slate-500 dark:text-zinc-400">
                          {conv.last_message?.content || 'Say hello!'}
                        </span>
                        {conv.unread_count > 0 && (
                          <span className="flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded-full bg-[#EC45F5] px-1 text-[10px] font-bold text-white">
                            {conv.unread_count}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* Right Chat Area */}
      <section className="flex min-h-0 flex-col md:col-span-8">
        {error && (
          <div className="m-3 rounded-xl border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {!activeId ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#B85CFF]/15 text-[#B85CFF]">
              <MessageSquare className="h-6 w-6" />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
              Select a conversation to start messaging.
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
              Message any client or freelancer directly — no connection or project required.
            </p>
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="tb-hero-gradient mt-4 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Start Chat
            </button>
          </div>
        ) : (
          <>
            {/* Conversation Header */}
            <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-[#242424]">
              {otherUser?.avatar_url ? (
                <img
                  src={otherUser.avatar_url}
                  alt={otherUser.full_name}
                  className="h-9 w-9 rounded-full object-cover"
                />
              ) : (
                <div className="tb-hero-gradient flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold text-white">
                  {getInitials(otherUser?.full_name || otherUser?.username || 'TB')}
                </div>
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                  {otherUser?.full_name || 'Conversation'}
                </p>
                {otherUser?.username && (
                  <p className="truncate text-[11px] text-[#00C8F5]">
                    @{otherUser.username} • {otherUser.role}
                  </p>
                )}
              </div>
            </div>

            {/* Message History */}
            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
              {loadingMsgs ? (
                <div className="flex items-center justify-center py-12 text-xs text-slate-400">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading messages…
                </div>
              ) : messages.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-500 dark:text-zinc-400">
                  No messages yet. Say hello to start the conversation!
                </p>
              ) : (
                messages.map((m) => {
                  const mine = m.sender_id === user?.id;
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-xs shadow-xs ${
                          mine
                            ? 'rounded-br-sm bg-gradient-to-r from-[#B85CFF] to-[#EC45F5] text-white'
                            : 'rounded-bl-sm border border-slate-200 bg-slate-50 text-slate-900 dark:border-[#242424] dark:bg-[#151515] dark:text-zinc-100'
                        }`}
                      >
                        <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                        <p className={`mt-1 text-[10px] ${mine ? 'text-white/75' : 'text-slate-400'}`}>
                          {formatTime(m.created_at)}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={endRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={(e) => void handleSend(e)}
              className="flex items-end gap-2 border-t border-slate-200 p-3 dark:border-[#242424]"
            >
              <textarea
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Write a message… (Enter to send)"
                className="max-h-28 min-h-[40px] flex-1 resize-y rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white dark:placeholder-zinc-500"
              />
              <button
                type="submit"
                disabled={!draft.trim() || sending}
                className="tb-hero-gradient inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
              >
                {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                <span>Send</span>
              </button>
            </form>
          </>
        )}
      </section>

      {/* Start Chat User Picker Modal */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-[#242424] dark:bg-[#101010]">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Start Chat</h3>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="rounded-full p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1c1c20]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
              Search any Client or Freelancer to open a private 1:1 conversation.
            </p>
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                autoFocus
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search by name or @username…"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
              />
            </div>

            <div className="mt-3 max-h-72 space-y-1.5 overflow-y-auto">
              {loadingUsers ? (
                <div className="flex items-center justify-center py-8 text-xs text-slate-400">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Searching users…
                </div>
              ) : directoryUsers.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500 dark:text-zinc-400">No users found.</p>
              ) : (
                directoryUsers.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    disabled={startingUserId === u.id}
                    onClick={() => void handlePickUser(u)}
                    className="flex w-full items-center gap-3 rounded-xl border border-slate-200 px-3 py-2.5 text-left transition hover:border-[#B85CFF]/60 hover:bg-[#B85CFF]/10 disabled:opacity-50 dark:border-[#242424] dark:bg-[#141418]"
                  >
                    {u.avatar_url ? (
                      <img src={u.avatar_url} alt={u.full_name} className="h-9 w-9 shrink-0 rounded-full object-cover" />
                    ) : (
                      <div className="tb-hero-gradient flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white">
                        {getInitials(u.full_name || u.username)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-slate-900 dark:text-white">{u.full_name}</p>
                      <p className="truncate text-[11px] text-[#00C8F5]">
                        @{u.username} • <span className="capitalize">{u.role}</span>
                      </p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
