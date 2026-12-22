import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowLeft, Loader2, Send } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import {
  createOrGetDirectConversation,
  fetchDirectMessages,
  markDirectConversationRead,
  sendDirectMessage,
  type DirectChatUser,
  type DirectMessageItem,
} from '../services/api';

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
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function ClientDirectChatPage() {
  const { freelancerId = '' } = useParams<{ freelancerId: string }>();
  const { user, session } = useAuth();
  const accessToken = session?.access_token || '';

  const [convId, setConvId] = useState<string | null>(null);
  const [otherUser, setOtherUser] = useState<DirectChatUser | null>(null);
  const [messages, setMessages] = useState<DirectMessageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);

  const loadChat = useCallback(async () => {
    if (!accessToken || !freelancerId) return;
    setLoading(true);
    setError(null);
    setConvId(null);
    setMessages([]);
    try {
      const convRes = await createOrGetDirectConversation(accessToken, freelancerId);
      const cid = convRes.conversation.id;
      setConvId(cid);
      if (convRes.conversation.other_user) {
        setOtherUser(convRes.conversation.other_user);
      }
      const msgRes = await fetchDirectMessages(accessToken, cid);
      setMessages(msgRes.messages || []);
      if (msgRes.other_user) {
        setOtherUser(msgRes.other_user);
      }
      void markDirectConversationRead(accessToken, cid).catch(() => {});
      window.setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open direct chat.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, freelancerId]);

  useEffect(() => {
    void loadChat();
  }, [loadChat]);

  const handleSend = async (e?: FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || !accessToken || !convId || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await sendDirectMessage(accessToken, convId, text);
      setDraft('');
      setMessages((prev) => [...prev, res.message]);
      window.setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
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

  const displayName = otherUser?.full_name || otherUser?.username || 'Freelancer';
  const displayHandle = otherUser?.username || '';

  return (
    <div className="min-h-[calc(100dvh-3.5rem)] w-full bg-slate-50 px-3 py-4 sm:px-6 sm:py-6 dark:bg-[#050505]">
      {/* Compact centered Human-only chat panel — NO sidebar, NO AI tabs */}
      <div className="mx-auto flex h-[calc(100dvh-6.5rem)] w-full max-w-[760px] flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-[#242424] dark:bg-[#0A0A0A]">
        <header className="flex shrink-0 items-center gap-3 border-b border-slate-200/80 bg-purple-500/[0.04] px-4 py-3 dark:border-[#242424] dark:bg-[#B85CFF]/[0.06]">
          <Link
            to={displayHandle ? `/app/freelancers/${encodeURIComponent(displayHandle)}` : '/client/dashboard'}
            aria-label="Back"
            title="Back"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-[#B85CFF] hover:text-[#B85CFF] dark:border-[#242424] dark:bg-[#141414] dark:text-zinc-200"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>

          <Link
            to={displayHandle ? `/app/freelancers/${encodeURIComponent(displayHandle)}` : '#'}
            className="relative shrink-0"
          >
            {otherUser?.avatar_url ? (
              <img
                src={otherUser.avatar_url}
                alt={displayName}
                className="h-10 w-10 rounded-full object-cover ring-2 ring-[#B85CFF]/30"
              />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-[#B85CFF] to-[#00C8F5] text-xs font-bold text-white">
                {getInitials(displayName)}
              </div>
            )}
          </Link>

          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-bold text-slate-900 dark:text-white">{displayName}</h1>
            <p className="truncate text-[11px] text-[#00C8F5]">
              {displayHandle ? `@${displayHandle}` : ''}
              {otherUser?.primary_skill ? ` • ${otherUser.primary_skill}` : ''}
            </p>
          </div>
        </header>

        {error && (
          <div role="alert" className="mx-4 mt-3 rounded-xl border border-rose-500/40 bg-rose-950/30 px-3.5 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-xs text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading conversation…
            </div>
          ) : messages.length === 0 ? (
            <p className="py-12 text-center text-xs text-slate-500 dark:text-zinc-400">
              No messages with {displayName} yet. Say hello to start your direct conversation!
            </p>
          ) : (
            messages.map((m) => {
              const mine = m.sender_id === user?.id;
              return (
                <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-xs shadow-xs ${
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

        <form
          onSubmit={(e) => void handleSend(e)}
          className="flex shrink-0 items-end gap-2 border-t border-slate-200 p-3 dark:border-[#242424]"
        >
          <textarea
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={`Message ${displayName}… (Enter to send)`}
            className="max-h-28 min-h-[40px] flex-1 resize-y rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white dark:placeholder-zinc-500"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending || !convId}
            className="tb-hero-gradient inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            <span>Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}
