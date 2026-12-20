import { useState } from 'react';
import { ArrowLeft, Bot, FolderKanban, MessageSquare, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ConnectedFreelancerItem } from '../../types/clientWorkspace';
import { DirectHumanChatTab } from './DirectHumanChatTab';
import { FreelancerAiTab } from './FreelancerAiTab';

interface FreelancerWorkspacePanelProps {
  freelancer: ConnectedFreelancerItem | null;
  onBackMobile: () => void;
  onConversationReady?: (projectId: string, conversationId: string) => void;
}

type WorkspaceTab = 'human' | 'freelancer_ai';

export function FreelancerWorkspacePanel({
  freelancer,
  onBackMobile,
  onConversationReady,
}: FreelancerWorkspacePanelProps) {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('human');

  if (!freelancer) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center p-8 text-center">
        <div className="tb-hero-gradient tb-neon-glow mb-4 flex h-16 w-16 items-center justify-center rounded-2xl text-2xl font-bold text-white">
          TB
        </div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">
          Your workspace, connected.
        </h2>
        <p className="mt-2 max-w-md text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
          Select any connected freelancer to open their full-screen collaboration workspace with Human Chat and their Personal AI Assistant.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Link
            to="/client/projects"
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
          >
            My Projects
          </Link>
          <Link
            to="/app/explore"
            className="tb-hero-gradient rounded-xl px-4 py-2 text-xs font-semibold text-white"
          >
            Discover Freelancers
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-slate-50 dark:bg-[#050505]">
      {/* B. Conversation Header (Subtle participant highlight) */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-purple-500/[0.04] px-4 py-3 sm:px-6 dark:border-[#242424] dark:bg-[#B85CFF]/[0.06]">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="Back navigation"
            title="Back"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-[#B85CFF] hover:text-[#B85CFF] dark:border-[#242424] dark:bg-[#141414] dark:text-zinc-200"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          <Link
            to={`/app/freelancers/${encodeURIComponent(freelancer.username)}`}
            className="relative shrink-0"
            title={`View @${freelancer.username} profile`}
          >
            {freelancer.avatar_url ? (
              <img
                src={freelancer.avatar_url}
                alt={freelancer.full_name}
                className="h-11 w-11 rounded-full object-cover ring-2 ring-[#B85CFF]/30"
              />
            ) : (
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-[#B85CFF] to-[#00C8F5] text-sm font-bold text-white">
                {freelancer.full_name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <span
              className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-500 dark:border-[#0A0A0A]"
              title="Connected collaborator"
            />
          </Link>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-sm font-bold text-slate-900 sm:text-base dark:text-white">
                {freelancer.full_name}
              </h1>
              <span className="truncate text-xs font-medium text-slate-500 dark:text-zinc-400">
                @{freelancer.username}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold capitalize text-emerald-700 dark:text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {freelancer.connection_status || 'Connected'}
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-zinc-400">
              <span className="font-medium text-slate-700 dark:text-zinc-200">
                {freelancer.primary_skill || 'Specialist'}
              </span>{' '}
              • Project:{' '}
              <span className="font-medium text-[#00C8F5]">{freelancer.project_title}</span>
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Link
            to={`/client/projects/${freelancer.project_id}`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-[#B85CFF] hover:text-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-zinc-200"
          >
            <FolderKanban className="h-3.5 w-3.5 text-[#B85CFF]" />
            <span>Project Details</span>
          </Link>
        </div>
      </header>

      {/* C. Conversation Tabs — EXACTLY TWO TABS (No vertical divider; subtle gap & distinct accents) */}
      <nav
        aria-label="Conversation mode tabs"
        className="grid shrink-0 grid-cols-2 gap-2 border-b border-slate-200/80 bg-white p-2 dark:border-[#242424] dark:bg-[#0A0A0A]"
      >
        <button
          type="button"
          onClick={() => setActiveTab('human')}
          aria-selected={activeTab === 'human'}
          className={`flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition sm:text-sm ${
            activeTab === 'human'
              ? 'bg-[#B85CFF]/12 text-[#B85CFF] shadow-xs dark:bg-[#B85CFF]/15'
              : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-[#141418] dark:hover:text-white'
          }`}
        >
          <MessageSquare className="h-4 w-4 shrink-0" />
          <span>Human Chat</span>
          <span className="hidden rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 sm:inline dark:bg-[#181818] dark:text-zinc-400">
            Client ↔ Freelancer
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('freelancer_ai')}
          aria-selected={activeTab === 'freelancer_ai'}
          className={`flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition sm:text-sm ${
            activeTab === 'freelancer_ai'
              ? 'bg-[#00C8F5]/12 text-[#00C8F5] shadow-xs dark:bg-[#00C8F5]/15'
              : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-[#141418] dark:hover:text-white'
          }`}
        >
          <Bot className="h-4 w-4 shrink-0" />
          <span>Freelancer AI</span>
          <span className="hidden items-center gap-1 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-medium text-[#00C8F5] sm:inline-flex">
            <Sparkles className="h-2.5 w-2.5" />
            Personal AI Assistant
          </span>
        </button>
      </nav>

      {/* Full-viewport Active Conversation Area */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {activeTab === 'human' ? (
          <DirectHumanChatTab
            key={`human-${freelancer.project_id}-${freelancer.freelancer_id}`}
            freelancer={freelancer}
            onConversationReady={(cid) => onConversationReady?.(freelancer.project_id, cid)}
          />
        ) : (
          <FreelancerAiTab
            key={`fai-${freelancer.project_id}-${freelancer.freelancer_id}`}
            freelancer={freelancer}
          />
        )}
      </div>
    </div>
  );
}
