import type { ReactNode } from 'react';
import { Brain, Pause, Play, Square, X } from 'lucide-react';

interface PersonalTwinMemoryModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  discoveryStatus?: string;
  onDiscoveryAction?: (action: 'start' | 'pause' | 'resume' | 'stop') => Promise<void> | void;
  extraSections?: ReactNode;
  children: ReactNode;
}

export function PersonalTwinMemoryModal({
  open,
  onClose,
  title = 'Memory & Preferences',
  discoveryStatus = 'active',
  onDiscoveryAction,
  extraSections,
  children,
}: PersonalTwinMemoryModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-slate-50 shadow-2xl dark:border-[#242424] dark:bg-[#080A0F]">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3.5 dark:border-[#242424] dark:bg-[#0D1017]">
          <div className="flex items-center gap-2.5">
            <div className="tb-hero-gradient flex h-8 w-8 items-center justify-center rounded-xl text-white">
              <Brain className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">{title}</h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Private to your account · Review, edit, confirm, or remove learned preferences
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onDiscoveryAction && (
              <div className="hidden items-center gap-1.5 sm:flex">
                {discoveryStatus !== 'active' ? (
                  <button
                    type="button"
                    onClick={() => void onDiscoveryAction(discoveryStatus === 'paused' ? 'resume' : 'start')}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                  >
                    <Play className="h-3 w-3" /> {discoveryStatus === 'paused' ? 'Resume Learning' : 'Start Learning'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void onDiscoveryAction('pause')}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                    >
                      <Pause className="h-3 w-3" /> Pause Learning
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDiscoveryAction('stop')}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
                    >
                      <Square className="h-3 w-3" /> Stop Questions
                    </button>
                  </>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Memory Panel"
              className="rounded-xl p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
          {children}
          {extraSections}
        </div>
      </div>
    </div>
  );
}
