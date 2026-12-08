import { useState } from 'react';
import { Check, Copy, FileText, Loader2, MessageSquare, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import type {
  FreelancerChatSummaryDraft,
  FreelancerClientQuestionsDraft,
  FreelancerUpdateDraft,
} from '../../types/freelancerAi';

interface FreelancerAIRecommendationsProps {
  questionsDraft: FreelancerClientQuestionsDraft | null;
  chatSummary: FreelancerChatSummaryDraft | null;
  updateDraft: FreelancerUpdateDraft | null;
  loadingQuestions: boolean;
  loadingSummary: boolean;
  loadingUpdate: boolean;
  onPrepareQuestions: (focusArea: string) => Promise<void>;
  onSummarizeChat: () => Promise<void>;
  onDraftUpdate: (notes: string) => Promise<void>;
}

export function FreelancerAIRecommendations({
  questionsDraft,
  chatSummary,
  updateDraft,
  loadingQuestions,
  loadingSummary,
  loadingUpdate,
  onPrepareQuestions,
  onSummarizeChat,
  onDraftUpdate,
}: FreelancerAIRecommendationsProps) {
  const [questionFocus, setQuestionFocus] = useState('');
  const [editedQuestionMsg, setEditedQuestionMsg] = useState('');
  const [progressNotes, setProgressNotes] = useState('');
  const [editedUpdateMsg, setEditedUpdateMsg] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // ignore
    }
  };

  const questionMsg = editedQuestionMsg || questionsDraft?.draft_message || '';
  const statusMsg = editedUpdateMsg || updateDraft?.draft_message || '';

  return (
    <div className="space-y-4">
      {/* Client Question Preparation */}
      <section className="rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#0B1F3A] dark:text-white">
              <Sparkles className="h-4 w-4 text-sky-600" />
              Client Question Preparation
            </h3>
            <p className="text-[11px] text-slate-500">
              AI-generated draft only — review, edit, copy, and send manually in Project Messages.
            </p>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={questionFocus}
              onChange={(e) => setQuestionFocus(e.target.value)}
              placeholder="Topic focus (optional)..."
              className="rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <button
              type="button"
              disabled={loadingQuestions}
              onClick={() => void onPrepareQuestions(questionFocus)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F294A] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              {loadingQuestions && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Prepare Questions
            </button>
          </div>
        </div>

        {questionsDraft && (
          <div className="mt-4 space-y-3">
            <div className="grid gap-2.5 md:grid-cols-2">
              {questionsDraft.topic_groups.map((grp, idx) => (
                <div key={`${grp.topic}-${idx}`} className="rounded-xl border border-slate-100 p-3 text-xs dark:border-slate-800">
                  <p className="font-bold text-[#0B1F3A] dark:text-sky-200">{grp.topic}</p>
                  {grp.why_needed && <p className="mt-0.5 text-[11px] text-slate-500">{grp.why_needed}</p>}
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-700 dark:text-slate-300">
                    {grp.questions.map((q, qi) => (
                      <li key={qi}>{q}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3 dark:border-amber-900/50 dark:bg-amber-950/20">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">
                  AI-Generated Draft Message (Not Sent)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copyText('q', questionMsg)}
                    className="inline-flex items-center gap-1 rounded bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 shadow-sm dark:bg-slate-900 dark:text-slate-200"
                  >
                    {copiedKey === 'q' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === 'q' ? 'Copied' : 'Copy'}
                  </button>
                  <Link
                    to="/freelancer/messages"
                    className="inline-flex items-center gap-1 rounded bg-[#0F294A] px-2 py-1 text-[11px] font-semibold text-white"
                  >
                    <MessageSquare className="h-3 w-3" />
                    Open Project Chat
                  </Link>
                </div>
              </div>
              <textarea
                rows={4}
                value={questionMsg}
                onChange={(e) => setEditedQuestionMsg(e.target.value)}
                className="w-full rounded-lg border border-amber-200 bg-white p-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
          </div>
        )}
      </section>

      {/* Summarize Chat & Draft Update */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#0B1F3A] dark:text-white">
              <FileText className="h-4 w-4 text-sky-600" />
              Authorized Chat Summary
            </h3>
            <button
              type="button"
              disabled={loadingSummary}
              onClick={() => void onSummarizeChat()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F294A] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              {loadingSummary && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Summarize Chat
            </button>
          </div>
          {chatSummary && (
            <div className="mt-3 space-y-2 text-xs text-slate-700 dark:text-slate-300">
              <p className="rounded-xl bg-sky-50/70 p-3 dark:bg-slate-900">{chatSummary.summary}</p>
              {chatSummary.client_instructions.length > 0 && (
                <p>
                  <strong>Client Instructions:</strong> {chatSummary.client_instructions.join('; ')}
                </p>
              )}
              {chatSummary.unresolved_questions.length > 0 && (
                <p>
                  <strong>Unresolved Questions:</strong> {chatSummary.unresolved_questions.join('; ')}
                </p>
              )}
              {chatSummary.action_items.length > 0 && (
                <p>
                  <strong>Action Items:</strong> {chatSummary.action_items.join('; ')}
                </p>
              )}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#0B1F3A] dark:text-white">Draft Project Status Update</h3>
            <button
              type="button"
              disabled={loadingUpdate}
              onClick={() => void onDraftUpdate(progressNotes)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F294A] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              {loadingUpdate && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Draft Update
            </button>
          </div>
          <input
            type="text"
            value={progressNotes}
            onChange={(e) => setProgressNotes(e.target.value)}
            placeholder="What progress did you complete?"
            className="mt-3 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          {updateDraft && (
            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">
                <span>AI-Generated Draft (Review Before Sending)</span>
                <button
                  type="button"
                  onClick={() => void copyText('u', statusMsg)}
                  className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {copiedKey === 'u' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                  {copiedKey === 'u' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <textarea
                rows={4}
                value={statusMsg}
                onChange={(e) => setEditedUpdateMsg(e.target.value)}
                className="w-full rounded-xl border border-amber-200 bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
