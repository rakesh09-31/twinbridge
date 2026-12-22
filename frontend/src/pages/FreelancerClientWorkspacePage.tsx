import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowLeft, Bot, Loader2, MessageSquare, Send, Sparkles } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import {
  createOrGetDirectConversation,
  fetchClientAiHistoryForFreelancer,
  fetchDirectMessages,
  markDirectConversationRead,
  sendClientAiChatForFreelancer,
  sendDirectMessage,
  type ClientAiChatMessage,
  type DirectMessageItem,
} from '../services/api';

function getInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'CL'
  );
}

function formatTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function FreelancerClientWorkspacePage() {
  const { username } = useParams<{ username: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const clientId = searchParams.get('clientId') || '';
  const initialTab = searchParams.get('tab') === 'ai' ? 'ai' : 'human';

  const { user, session } = useAuth();
  const accessToken = session?.access_token || '';

  const [activeTab, setActiveTab] = useState<'human' | 'ai'>(initialTab);
  const [clientInfo, setClientInfo] = useState<{
    id: string;
    username: string;
    full_name: string;
    avatar_url?: string | null;
  } | null>(null);

  // Human Chat state (scoped strictly to this selected client — no sidebar list)
  const [dmConvId, setDmConvId] = useState<string | null>(null);
  const [dmMessages, setDmMessages] = useState<DirectMessageItem[]>([]);
  const [loadingDm, setLoadingDm] = useState(false);
  const [sendingDm, setSendingDm] = useState(false);
  const [draftDm, setDraftDm] = useState('');

  // Client AI Chat state (scoped strictly to this selected client)
  const [aiMessages, setAiMessages] = useState<ClientAiChatMessage[]>([]);
  const [aiModel, setAiModel] = useState<string>('Gemini');
  const [loadingAi, setLoadingAi] = useState(false);
  const [sendingAi, setSendingAi] = useState(false);
  const [draftAi, setDraftAi] = useState('');

  const [error, setError] = useState<string | null>(null);
  const dmEndRef = useRef<HTMLDivElement | null>(null);
  const aiEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setActiveTab(searchParams.get('tab') === 'ai' ? 'ai' : 'human');
  }, [searchParams]);

  // Reset messages cleanly when switching to a different client
  useEffect(() => {
    setDmConvId(null);
    setDmMessages([]);
    setAiMessages([]);
    setClientInfo(null);
    setError(null);
  }, [clientId]);

  // Load isolated 1:1 Human Chat for this exact client
  const loadHumanChat = useCallback(async () => {
    if (!accessToken || !clientId) return;
    setLoadingDm(true);
    setError(null);
    try {
      const convRes = await createOrGetDirectConversation(accessToken, clientId);
      const cid = convRes.conversation.id;
      setDmConvId(cid);
      if (convRes.conversation.other_user) {
        setClientInfo(convRes.conversation.other_user);
      }
      const msgRes = await fetchDirectMessages(accessToken, cid);
      setDmMessages(msgRes.messages || []);
      if (msgRes.other_user) {
        setClientInfo(msgRes.other_user);
      }
      void markDirectConversationRead(accessToken, cid).catch(() => {});
      window.setTimeout(() => dmEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open Human Chat.');
    } finally {
      setLoadingDm(false);
    }
  }, [accessToken, clientId]);

  // Load isolated Client AI Chat for this exact client
  const loadAiHistory = useCallback(async () => {
    if (!accessToken || !clientId) return;
    setLoadingAi(true);
    setError(null);
    try {
      const res = await fetchClientAiHistoryForFreelancer(accessToken, clientId);
      setClientInfo(res.client);
      setAiMessages(res.messages || []);
      window.setTimeout(() => aiEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Client AI Chat.');
    } finally {
      setLoadingAi(false);
    }
  }, [accessToken, clientId]);

  useEffect(() => {
    if (activeTab === 'human') {
      void loadHumanChat();
    } else {
      void loadAiHistory();
    }
  }, [activeTab, loadAiHistory, loadHumanChat]);

  const switchTab = (next: 'human' | 'ai') => {
    setActiveTab(next);
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  const handleSendDm = async (e?: FormEvent) => {
    e?.preventDefault();
    const text = draftDm.trim();
    if (!text || !accessToken || !dmConvId || sendingDm) return;
    setSendingDm(true);
    setError(null);
    try {
      const res = await sendDirectMessage(accessToken, dmConvId, text);
      setDraftDm('');
      setDmMessages((prev) => [...prev, res.message]);
      window.setTimeout(() => dmEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSendingDm(false);
    }
  };

  const handleSendAi = async (e?: FormEvent) => {
    e?.preventDefault();
    const text = draftAi.trim();
    if (!text || !accessToken || !clientId || sendingAi) return;
    setSendingAi(true);
    setError(null);
    const optimistic: ClientAiChatMessage = {
      id: `local-${Date.now()}`,
      role: 'user',
      content: text,
      created_at: new Date().toISOString(),
    };
    setAiMessages((prev) => [...prev, optimistic]);
    setDraftAi('');
    try {
      const res = await sendClientAiChatForFreelancer(accessToken, clientId, text);
      if (res.model) setAiModel(res.model);
      setAiMessages((prev) => [...prev, res.message]);
      window.setTimeout(() => aiEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach Client AI Assistant.');
    } finally {
      setSendingAi(false);
    }
  };

  const handleDmKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSendDm();
    }
  };

  const handleAiKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSendAi();
    }
  };

  const displayName = clientInfo?.full_name || username || 'Client';
  const displayHandle = clientInfo?.username || username || '';

  return (
    <div className="min-h-[calc(100dvh-3.5rem)] w-full bg-slate-50 px-3 py-4 sm:px-6 sm:py-6 dark:bg-[#050505]">
      {/* Compact centered chat panel — NO conversations sidebar */}
      <div className="mx-auto flex h-[calc(100dvh-6.5rem)] w-full max-w-[760px] flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-[#242424] dark:bg-[#0A0A0A]">
        {/* Header matching Client FreelancerWorkspacePanel */}
        <header className="flex shrink-0 items-center gap-3 border-b border-slate-200/80 bg-purple-500/[0.04] px-4 py-3 dark:border-[#242424] dark:bg-[#B85CFF]/[0.06]">
          <Link
            to="/freelancer/dashboard"
            aria-label="Back to Home"
            title="Back to Home"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-[#B85CFF] hover:text-[#B85CFF] dark:border-[#242424] dark:bg-[#141414] dark:text-zinc-200"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>

          <Link
            to={displayHandle ? `/app/freelancers/${encodeURIComponent(displayHandle)}` : '#'}
            className="relative shrink-0"
            title={`View @${displayHandle} profile`}
          >
            {clientInfo?.avatar_url ? (
              <img
                src={clientInfo.avatar_url}
                alt={displayName}
                className="h-10 w-10 rounded-full object-cover ring-2 ring-[#B85CFF]/30"
              />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-[#B85CFF] to-[#00C8F5] text-xs font-bold text-white">
                {getInitials(displayName)}
              </div>
            )}
            <span
              className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500 dark:border-[#0A0A0A]"
              title="Connected client"
            />
          </Link>

          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-bold text-slate-900 dark:text-white">{displayName}</h1>
            {displayHandle && (
              <p className="truncate text-[11px] text-[#00C8F5]">@{displayHandle}</p>
            )}
          </div>
        </header>

        {/* Two strictly separate tabs: Human Chat | Client AI Chat */}
        <nav
          aria-label="Client chat mode"
          className="grid shrink-0 grid-cols-2 gap-1.5 border-b border-slate-200 bg-white p-2 dark:border-[#242424] dark:bg-[#0A0A0A]"
        >
          <button
            type="button"
            onClick={() => switchTab('human')}
            aria-selected={activeTab === 'human'}
            className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition ${
              activeTab === 'human'
                ? 'bg-[#B85CFF]/15 text-[#B85CFF]'
                : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-[#141418] dark:hover:text-white'
            }`}
          >
            <MessageSquare className="h-4 w-4 shrink-0" />
            <span>Human Chat</span>
          </button>

          <button
            type="button"
            onClick={() => switchTab('ai')}
            aria-selected={activeTab === 'ai'}
            className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition ${
              activeTab === 'ai'
                ? 'bg-[#00C8F5]/15 text-[#0086A8] dark:text-[#00C8F5]'
                : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-[#141418] dark:hover:text-white'
            }`}
          >
            <Bot className="h-4 w-4 shrink-0" />
            <span>Client AI Chat</span>
          </button>
        </nav>

        {error && (
          <div role="alert" className="mx-4 mt-3 rounded-xl border border-rose-500/40 bg-rose-950/30 px-3.5 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* Active Chat Surface */}
        {activeTab === 'human' ? (
          <>
            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
              {loadingDm ? (
                <div className="flex items-center justify-center py-12 text-xs text-slate-400">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading conversation…
                </div>
              ) : dmMessages.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-500 dark:text-zinc-400">
                  No messages with {displayName} yet. Say hello!
                </p>
              ) : (
                dmMessages.map((m) => {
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
              <div ref={dmEndRef} />
            </div>

            <form
              onSubmit={(e) => void handleSendDm(e)}
              className="flex shrink-0 items-end gap-2 border-t border-slate-200 p-3 dark:border-[#242424]"
            >
              <textarea
                rows={1}
                value={draftDm}
                onChange={(e) => setDraftDm(e.target.value)}
                onKeyDown={handleDmKeyDown}
                placeholder={`Message ${displayName}… (Enter to send)`}
                className="max-h-28 min-h-[40px] flex-1 resize-y rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white dark:placeholder-zinc-500"
              />
              <button
                type="submit"
                disabled={!draftDm.trim() || sendingDm || !dmConvId}
                className="tb-hero-gradient inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
              >
                {sendingDm ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                <span>Send</span>
              </button>
            </form>
          </>
        ) : (
          <>
            <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 bg-cyan-500/[0.04] px-4 py-2 dark:border-[#242424] dark:bg-[#00C8F5]/[0.05]">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#00C8F5]" />
              <p className="truncate text-[11px] font-medium text-slate-600 dark:text-zinc-300">
                <strong className="text-[#0086A8] dark:text-[#00C8F5]">
                  {displayName}&apos;s AI Assistant
                </strong>{' '}
                • {aiModel} • Separate from Human Chat
              </p>
            </div>

            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
              {loadingAi ? (
                <div className="flex items-center justify-center py-12 text-xs text-slate-400">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#00C8F5]" /> Loading AI conversation…
                </div>
              ) : aiMessages.length === 0 ? (
                <div className="py-12 text-center">
                  <Bot className="mx-auto h-7 w-7 text-[#00C8F5]" />
                  <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
                    Ask {displayName}&apos;s AI Assistant
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                    Clarify requirements using {displayName}&apos;s authorized context.
                  </p>
                </div>
              ) : (
                aiMessages.map((m) => {
                  const mine = m.role === 'user';
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed shadow-xs ${
                          mine
                            ? 'rounded-br-sm bg-slate-900 text-white dark:bg-[#242424]'
                            : 'rounded-bl-sm border border-[#00C8F5]/30 bg-cyan-50/40 text-slate-900 dark:bg-[#0E161C] dark:text-zinc-100'
                        }`}
                      >
                        <p className="whitespace-pre-wrap">{m.content}</p>
                        {m.created_at && (
                          <p className="mt-1 text-[10px] opacity-60">{formatTime(m.created_at)}</p>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              {sendingAi && (
                <div className="flex items-center gap-2 text-xs text-[#00C8F5]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Thinking…</span>
                </div>
              )}
              <div ref={aiEndRef} />
            </div>

            <form
              onSubmit={(e) => void handleSendAi(e)}
              className="flex shrink-0 items-end gap-2 border-t border-slate-200 p-3 dark:border-[#242424]"
            >
              <textarea
                rows={1}
                value={draftAi}
                onChange={(e) => setDraftAi(e.target.value)}
                onKeyDown={handleAiKeyDown}
                placeholder={`Ask ${displayName}'s AI Assistant… (Enter to send)`}
                className="max-h-28 min-h-[40px] flex-1 resize-y rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 outline-none focus:border-[#00C8F5] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
              />
              <button
                type="submit"
                disabled={!draftAi.trim() || sendingAi}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[#00C8F5] px-4 text-xs font-semibold text-black transition hover:opacity-90 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" /> Send
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
