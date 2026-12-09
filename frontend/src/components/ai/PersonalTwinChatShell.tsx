import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import {
  Bot,
  Brain,
  Check,
  Copy,
  Loader2,
  MoreVertical,
  Paperclip,
  Pause,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
} from 'lucide-react';
import { MarkdownMessage } from '../chat/MarkdownMessage';

export interface TwinChatBubble {
  id: string;
  role: 'owner' | 'assistant';
  content: string;
  timestamp: string;
  learnedNote?: string | null;
  status?: string;
}

export interface TwinConversationHistoryItem {
  id: string;
  title: string;
  updated_at: string;
}

export interface TwinProjectOption {
  id: string;
  label: string;
}

interface PersonalTwinChatShellProps {
  messages: TwinChatBubble[];
  loading: boolean;
  sending: boolean;
  streaming?: boolean;
  aiOnline: boolean;
  error?: string | null;
  starterPrompts: string[];
  emptyGreeting: string;
  emptySubtitle: string;
  composerPlaceholder: string;
  discoveryStatus: string;
  pendingMemoryCount?: number;
  streamMode: boolean;
  onToggleStreamMode: () => void;
  onSend: (text: string) => Promise<void> | void;
  onStopStreaming?: () => void;
  onNewChat: () => Promise<void> | void;
  onOpenMemory: () => void;
  onDiscoveryAction: (action: 'start' | 'pause' | 'resume' | 'stop') => Promise<void> | void;
  onRefresh: () => Promise<void> | void;
  onAttachFile?: (file: File) => Promise<void> | void;
  attachingFile?: boolean;
  projects?: TwinProjectOption[];
  selectedProjectId?: string;
  onChangeProject?: (projectId: string) => void;
  onOpenProjectWorkspace?: (projectId: string) => void;
  recentConversations?: TwinConversationHistoryItem[];
  activeConversationId?: string | null;
  onSelectConversation?: (convId: string) => Promise<void> | void;
  onDeleteConversation?: (convId: string) => Promise<void> | void;
}

export function PersonalTwinChatShell({
  messages,
  loading,
  sending,
  streaming = false,
  aiOnline,
  error,
  starterPrompts,
  emptyGreeting,
  emptySubtitle,
  composerPlaceholder,
  discoveryStatus,
  pendingMemoryCount = 0,
  streamMode,
  onToggleStreamMode,
  onSend,
  onStopStreaming,
  onNewChat,
  onOpenMemory,
  onDiscoveryAction,
  onRefresh,
  onAttachFile,
  attachingFile = false,
  projects,
  selectedProjectId = '',
  onChangeProject,
  onOpenProjectWorkspace,
  recentConversations,
  activeConversationId,
  onSelectConversation,
  onDeleteConversation,
}: PersonalTwinChatShellProps) {
  const [input, setInput] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending, messages[messages.length - 1]?.content]);

  useEffect(() => {
    const handleClickOutside = (ev: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(ev.target as Node)) {
        setMenuOpen(false);
      }
    };
    if (menuOpen) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [menuOpen]);

  const resizeTextarea = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  };

  const submitCurrent = async (overrideText?: string) => {
    const clean = (overrideText ?? input).trim();
    if (!clean || sending) return;
    if (!overrideText) {
      setInput('');
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
    }
    await onSend(clean);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitCurrent();
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file && onAttachFile) {
      await onAttachFile(file);
    }
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-slate-50 dark:bg-[#050505]">
      {/* Minimal Chatbot Header */}
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-4 py-2.5 backdrop-blur sm:px-6 dark:border-[#1E222D] dark:bg-[#0A0C12]/95">
        <div className="flex min-w-0 items-center gap-3">
          <div className="tb-hero-gradient flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white shadow-sm">
            <Bot className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-bold text-slate-900 sm:text-base dark:text-white">
                My AI Twin
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  aiOnline
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    aiOnline ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                {aiOnline ? 'Online' : 'Offline'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void onNewChat()}
            disabled={sending}
            title="Start a new conversation"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-[#242424] dark:bg-[#12151E] dark:text-zinc-200 dark:hover:bg-[#191D28]"
          >
            <SquarePen className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">New chat</span>
          </button>

          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="AI Twin options"
              aria-expanded={menuOpen}
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 dark:border-[#242424] dark:bg-[#12151E] dark:text-zinc-300 dark:hover:bg-[#191D28]"
            >
              <MoreVertical className="h-4 w-4" />
            </button>

            {menuOpen && (
              <div className="absolute right-0 z-50 mt-2 w-72 rounded-2xl border border-slate-200 bg-white p-2 shadow-xl dark:border-[#242424] dark:bg-[#11141D]">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenMemory();
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:text-zinc-100 dark:hover:bg-white/5"
                >
                  <span className="flex items-center gap-2">
                    <Brain className="h-4 w-4 text-[#B85CFF]" />
                    Memory
                  </span>
                  {pendingMemoryCount > 0 && (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-300">
                      {pendingMemoryCount} pending
                    </span>
                  )}
                </button>

                <div className="my-1.5 border-t border-slate-100 dark:border-white/10" />

                <div className="px-3 py-1.5">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-400">
                    <span>Personal learning</span>
                    <span className="font-semibold uppercase text-[#B85CFF]">{discoveryStatus}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {discoveryStatus !== 'active' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          void onDiscoveryAction(discoveryStatus === 'paused' ? 'resume' : 'start');
                        }}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                      >
                        <Play className="h-3 w-3" />
                        {discoveryStatus === 'paused' ? 'Resume Learning' : 'Start Learning'}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            void onDiscoveryAction('pause');
                          }}
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-amber-300/60 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
                        >
                          <Pause className="h-3 w-3" /> Pause
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            void onDiscoveryAction('stop');
                          }}
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-rose-300/60 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300"
                        >
                          <Square className="h-3 w-3" /> Stop Questions
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {projects && onChangeProject && (
                  <>
                    <div className="my-1.5 border-t border-slate-100 dark:border-white/10" />
                    <div className="px-3 py-1.5">
                      <label className="mb-1 block text-[11px] text-slate-500 dark:text-zinc-400">
                        Project context (optional)
                      </label>
                      <select
                        aria-label="Select Project Context"
                        value={selectedProjectId}
                        onChange={(e) => {
                          onChangeProject(e.target.value);
                          setMenuOpen(false);
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 dark:border-white/10 dark:bg-[#090B10] dark:text-zinc-100"
                      >
                        <option value="">Personal AI Twin (General)</option>
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                      {selectedProjectId && onOpenProjectWorkspace && (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            onOpenProjectWorkspace(selectedProjectId);
                          }}
                          className="mt-1.5 w-full rounded-lg bg-[#0F294A] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#163864]"
                        >
                          Open Project Workspace
                        </button>
                      )}
                    </div>
                  </>
                )}

                {recentConversations && recentConversations.length > 0 && onSelectConversation && (
                  <>
                    <div className="my-1.5 border-t border-slate-100 dark:border-white/10" />
                    <div className="px-3 py-1">
                      <p className="mb-1 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        Recent chats
                      </p>
                      <div className="max-h-36 space-y-1 overflow-y-auto">
                        {recentConversations.slice(0, 6).map((c) => (
                          <div key={c.id} className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setMenuOpen(false);
                                void onSelectConversation(c.id);
                              }}
                              className={`min-w-0 flex-1 truncate rounded-lg px-2 py-1 text-left text-[11px] ${
                                activeConversationId === c.id
                                  ? 'bg-[#B85CFF]/15 font-semibold text-[#B85CFF]'
                                  : 'text-slate-700 hover:bg-slate-100 dark:text-zinc-300 dark:hover:bg-white/5'
                              }`}
                            >
                              {c.title}
                            </button>
                            {onDeleteConversation && (
                              <button
                                type="button"
                                onClick={() => void onDeleteConversation(c.id)}
                                title="Delete chat"
                                className="rounded p-1 text-slate-400 hover:text-rose-500"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                <div className="my-1.5 border-t border-slate-100 dark:border-white/10" />

                <div className="flex items-center justify-between px-3 py-1.5">
                  <button
                    type="button"
                    onClick={onToggleStreamMode}
                    className="text-xs font-medium text-slate-700 hover:text-slate-950 dark:text-zinc-300 dark:hover:text-white"
                  >
                    Streaming: {streamMode ? 'On' : 'Off'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      void onRefresh();
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white"
                  >
                    <RefreshCw className="h-3 w-3" /> Refresh
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {error && (
        <div className="shrink-0 border-b border-rose-500/20 bg-rose-500/10 px-4 py-2 text-center text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Independent Scrollable Conversation Viewport */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-3 py-5 sm:px-6">
          {loading ? (
            <div className="m-auto flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-[#B85CFF]" />
              Loading your AI Twin...
            </div>
          ) : messages.length === 0 ? (
            <div className="m-auto flex max-w-lg flex-col items-center py-8 text-center">
              <div className="tb-hero-gradient mb-4 flex h-14 w-14 items-center justify-center rounded-2xl text-white shadow-lg shadow-purple-500/20">
                <Bot className="h-7 w-7" />
              </div>
              <h2 className="text-lg font-bold text-slate-900 sm:text-xl dark:text-white">
                {emptyGreeting}
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-500 sm:text-sm dark:text-zinc-400">
                {emptySubtitle}
              </p>

              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {starterPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void submitCurrent(prompt)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 shadow-xs transition hover:border-[#B85CFF]/50 hover:text-[#B85CFF] dark:border-[#242424] dark:bg-[#11141D] dark:text-zinc-200"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#B85CFF]" />
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {messages.map((m) => {
                const isOwner = m.role === 'owner';
                return (
                  <div
                    key={m.id}
                    className={`flex items-start gap-2.5 sm:gap-3 ${
                      isOwner ? 'justify-end' : 'justify-start'
                    }`}
                  >
                    {!isOwner && (
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#B85CFF] to-cyan-500 text-white shadow-xs">
                        <Bot className="h-3.5 w-3.5" />
                      </div>
                    )}

                    <div
                      className={`group min-w-0 ${
                        isOwner
                          ? 'max-w-[85%] rounded-2xl rounded-br-sm bg-[#0F294A] px-4 py-2.5 text-sm text-white shadow-xs sm:max-w-[75%] dark:bg-[#231936] dark:text-zinc-100'
                          : 'max-w-[90%] rounded-2xl rounded-tl-sm border border-slate-200/80 bg-white px-4 py-3 text-sm text-slate-800 shadow-xs sm:max-w-[84%] dark:border-[#1E222D] dark:bg-[#10131B] dark:text-zinc-100'
                      }`}
                    >
                      {isOwner ? (
                        <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                      ) : m.content ? (
                        <MarkdownMessage content={m.content} />
                      ) : (
                        <div className="flex items-center gap-1.5 py-1 text-xs text-slate-400">
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#B85CFF]" />
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#B85CFF] [animation-delay:0.15s]" />
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#B85CFF] [animation-delay:0.3s]" />
                        </div>
                      )}

                      {!isOwner && m.learnedNote && (
                        <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#B85CFF]/10 px-2.5 py-0.5 text-[10px] font-medium text-[#B85CFF]">
                          <Sparkles className="h-2.5 w-2.5" />
                          {m.learnedNote}
                        </p>
                      )}

                      <div
                        className={`mt-1.5 flex items-center gap-2 text-[10px] ${
                          isOwner ? 'justify-end text-white/60' : 'justify-between text-slate-400 dark:text-zinc-500'
                        }`}
                      >
                        <span>{m.timestamp}</span>
                        {!isOwner && m.content && (
                          <button
                            type="button"
                            onClick={() => void handleCopy(m.id, m.content)}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 opacity-0 transition group-hover:opacity-100 hover:bg-slate-100 dark:hover:bg-white/10"
                            title="Copy response"
                          >
                            {copiedId === m.id ? (
                              <Check className="h-3 w-3 text-emerald-500" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {sending && !streaming && (
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#B85CFF] to-cyan-500 text-white">
                    <Bot className="h-3.5 w-3.5" />
                  </div>
                  <div className="rounded-2xl rounded-tl-sm border border-slate-200/80 bg-white px-4 py-3 dark:border-[#1E222D] dark:bg-[#10131B]">
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 animate-bounce rounded-full bg-[#B85CFF]" />
                      <span className="h-2 w-2 animate-bounce rounded-full bg-[#B85CFF] [animation-delay:0.15s]" />
                      <span className="h-2 w-2 animate-bounce rounded-full bg-[#B85CFF] [animation-delay:0.3s]" />
                    </div>
                  </div>
                </div>
              )}

              <div ref={endRef} />
            </div>
          )}
        </div>
      </div>

      {/* Fixed Bottom Composer */}
      <footer className="shrink-0 border-t border-slate-200/80 bg-white/95 px-3 py-2.5 backdrop-blur sm:px-6 sm:py-3 dark:border-[#1E222D] dark:bg-[#0A0C12]/95">
        <div className="mx-auto w-full max-w-3xl">
          <div className="flex items-end gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 shadow-xs focus-within:border-[#B85CFF]/60 dark:border-[#242424] dark:bg-[#11141D]">
            {onAttachFile && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".zip,.txt,.md,.json,.csv,.html,.css,.png,.jpg,.jpeg,.webp"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={sending || attachingFile}
                  title="Attach reference archive (.zip) or document"
                  aria-label="Attach file"
                  className="mb-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-200/60 hover:text-slate-900 disabled:opacity-40 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  {attachingFile ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
                </button>
              </>
            )}

            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                resizeTextarea(e.target);
              }}
              onKeyDown={handleKeyDown}
              disabled={sending}
              placeholder={composerPlaceholder}
              className="max-h-36 min-h-[24px] flex-1 resize-none bg-transparent py-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:opacity-60 dark:text-white dark:placeholder:text-zinc-500"
            />

            {streaming && onStopStreaming ? (
              <button
                type="button"
                onClick={onStopStreaming}
                aria-label="Stop response"
                className="mb-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white transition hover:bg-rose-700"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void submitCurrent()}
                disabled={sending || !input.trim()}
                aria-label="Send message"
                className="tb-hero-gradient mb-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white transition hover:opacity-90 disabled:opacity-40"
              >
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </button>
            )}
          </div>
          <p className="mt-1 text-center text-[10px] text-slate-400 dark:text-zinc-500">
            Enter to send · Shift + Enter for new line
          </p>
        </div>
      </footer>
    </div>
  );
}
