import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Bot, RefreshCw } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { FreelancerAIChat } from '../components/freelancer-ai/FreelancerAIChat';
import { FreelancerAIRecommendations } from '../components/freelancer-ai/FreelancerAIRecommendations';
import { FreelancerProjectAnalysis } from '../components/freelancer-ai/FreelancerProjectAnalysis';
import { FreelancerTechnicalPlan } from '../components/freelancer-ai/FreelancerTechnicalPlan';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import {
  draftFreelancerProjectUpdate,
  fetchFreelancerAiConversation,
  fetchFreelancerAiConversations,
  fetchFreelancerAiOverview,
  fetchFreelancerProjectAnalysis,
  fetchFreelancerTechnicalPlans,
  generateFreelancerTechnicalPlan,
  prepareFreelancerClientQuestions,
  runFreelancerProjectAnalysis,
  saveFreelancerTechnicalPlan,
  sendFreelancerAiChat,
  summarizeFreelancerProjectChat,
} from '../services/api';
import type {
  FreelancerAiMessage,
  FreelancerAiOverviewResponse,
  FreelancerChatSummaryDraft,
  FreelancerClientQuestionsDraft,
  FreelancerProjectAnalysisData,
  FreelancerProjectSummaryCard,
  FreelancerTechnicalPlanRecord,
  FreelancerUpdateDraft,
} from '../types/freelancerAi';

type WorkspaceTab = 'chat' | 'analysis' | 'plan' | 'communication';

export function FreelancerAIProjectPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const { session } = useAuth();

  const [tab, setTab] = useState<WorkspaceTab>('chat');
  const [overview, setOverview] = useState<FreelancerAiOverviewResponse | null>(null);
  const [project, setProject] = useState<FreelancerProjectSummaryCard | null>(null);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<FreelancerAiMessage[]>([]);
  const [analysis, setAnalysis] = useState<FreelancerProjectAnalysisData | null>(null);
  const [plan, setPlan] = useState<FreelancerTechnicalPlanRecord | null>(null);
  const [questionsDraft, setQuestionsDraft] = useState<FreelancerClientQuestionsDraft | null>(null);
  const [chatSummary, setChatSummary] = useState<FreelancerChatSummaryDraft | null>(null);
  const [updateDraft, setUpdateDraft] = useState<FreelancerUpdateDraft | null>(null);

  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [runningAnalysis, setRunningAnalysis] = useState(false);
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [loadingUpdate, setLoadingUpdate] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadWorkspace = useCallback(async () => {
    if (!session?.access_token || !projectId) return;
    setLoading(true);
    setError(null);
    try {
      const [ov, analysisRes, plansRes, convsRes] = await Promise.all([
        fetchFreelancerAiOverview(session.access_token),
        fetchFreelancerProjectAnalysis(session.access_token, projectId),
        fetchFreelancerTechnicalPlans(session.access_token, projectId),
        fetchFreelancerAiConversations(session.access_token, projectId),
      ]);
      setOverview(ov);
      setProject(analysisRes.project);
      setAnalysis(analysisRes.analysis?.analysis ?? null);
      setPlan(plansRes.plans[0] ?? null);
      if (convsRes.conversations.length > 0) {
        const cid = convsRes.conversations[0].id;
        setActiveConvId(cid);
        const convData = await fetchFreelancerAiConversation(session.access_token, cid);
        setMessages(convData.messages);
      } else {
        setActiveConvId(null);
        setMessages([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project AI workspace.');
    } finally {
      setLoading(false);
    }
  }, [projectId, session?.access_token]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const handleSendChat = async (text: string) => {
    if (!session?.access_token || !projectId || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await sendFreelancerAiChat(session.access_token, {
        project_id: projectId,
        conversation_id: activeConvId,
        message: text,
      });
      setActiveConvId(res.conversation.id);
      setMessages((prev) => [
        ...prev,
        ...(res.user_message ? [res.user_message] : []),
        ...(res.ai_message ? [res.ai_message] : []),
      ]);
      if (!res.ai_available && res.error) setError(res.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleRunAnalysis = async () => {
    if (!session?.access_token || !projectId) return;
    setRunningAnalysis(true);
    setError(null);
    try {
      const res = await runFreelancerProjectAnalysis(session.access_token, projectId);
      if (!res.ai_available || !res.analysis) {
        setError(res.error || 'AI analysis unavailable.');
        return;
      }
      setAnalysis(res.analysis.analysis);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run analysis.');
    } finally {
      setRunningAnalysis(false);
    }
  };

  const handleGeneratePlan = async (instructions: string) => {
    if (!session?.access_token || !projectId) return;
    setGeneratingPlan(true);
    setError(null);
    try {
      const res = await generateFreelancerTechnicalPlan(session.access_token, projectId, instructions);
      if (!res.ai_available || !res.plan) {
        setError(res.error || 'Technical plan generation unavailable.');
        return;
      }
      setPlan(res.plan);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate technical plan.');
    } finally {
      setGeneratingPlan(false);
    }
  };

  const handleSavePlan = async (payload: {
    title: string;
    project_understanding: string;
    phases: FreelancerTechnicalPlanRecord['phases'];
    is_freelancer_approved: boolean;
    status: 'draft' | 'approved' | 'outdated';
  }) => {
    if (!session?.access_token || !projectId || !plan?.id) return;
    setSavingPlan(true);
    setError(null);
    try {
      const res = await saveFreelancerTechnicalPlan(session.access_token, projectId, plan.id, payload);
      setPlan(res.plan);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save technical plan.');
    } finally {
      setSavingPlan(false);
    }
  };

  const handlePrepareQuestions = async (focusArea: string) => {
    if (!session?.access_token || !projectId) return;
    setLoadingQuestions(true);
    setError(null);
    try {
      const res = await prepareFreelancerClientQuestions(session.access_token, projectId, focusArea);
      if (!res.ai_available || !res.questions) {
        setError(res.error || 'Question preparation unavailable.');
        return;
      }
      setQuestionsDraft(res.questions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to prepare questions.');
    } finally {
      setLoadingQuestions(false);
    }
  };

  const handleSummarizeChat = async () => {
    if (!session?.access_token || !projectId) return;
    setLoadingSummary(true);
    setError(null);
    try {
      const res = await summarizeFreelancerProjectChat(session.access_token, projectId);
      if (!res.ai_available || !res.summary) {
        setError(res.error || 'Chat summarization unavailable.');
        return;
      }
      setChatSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to summarize chat.');
    } finally {
      setLoadingSummary(false);
    }
  };

  const handleDraftUpdate = async (notes: string) => {
    if (!session?.access_token || !projectId) return;
    setLoadingUpdate(true);
    setError(null);
    try {
      const res = await draftFreelancerProjectUpdate(session.access_token, projectId, notes);
      if (!res.ai_available || !res.draft) {
        setError(res.error || 'Update drafting unavailable.');
        return;
      }
      setUpdateDraft(res.draft);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to draft update.');
    } finally {
      setLoadingUpdate(false);
    }
  };

  const modelReady = Boolean(overview?.ai_health.model_available);

  return (
    <PortalLayout
      portalRole="freelancer"
      title={project?.title || project?.project_title || 'Project AI Workspace'}
      subtitle="Project-scoped RAG analysis, editable 7-phase technical plans, and AI-assisted client communication drafts."
      action={
        <Link
          to="/freelancer/ai-assistant"
          className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 px-3 py-1.5 text-xs font-semibold text-[#0F294A] dark:border-slate-700 dark:text-sky-200"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to AI Dashboard
        </Link>
      }
    >
      <div className="space-y-5">
        {/* Top bar */}
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <div className="flex items-center gap-2.5">
            <Bot className="h-5 w-5 text-sky-600" />
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                modelReady ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'
              }`}
            >
              {modelReady ? 'AI Available' : 'AI Temporarily Unavailable'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label="Switch Project"
              value={projectId}
              onChange={(e) => navigate(`/freelancer/ai-assistant/${e.target.value}`)}
              className="rounded-xl border border-sky-200 bg-sky-50/40 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              {(overview?.projects.active ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title || p.project_title || 'Project'}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadWorkspace()}
              className="inline-flex items-center gap-1 rounded-xl border border-sky-200 px-2.5 py-1.5 text-xs font-semibold dark:border-slate-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </section>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
            {error}
          </div>
        )}

        {/* Workspace Tabs */}
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['chat', 'AI Chat'],
              ['analysis', '14-Point Analysis'],
              ['plan', '7-Phase Technical Plan'],
              ['communication', 'Questions, Summary & Drafts'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
                tab === key
                  ? 'bg-[#0F294A] text-white'
                  : 'border border-sky-200 bg-white text-[#0F294A] hover:bg-sky-50 dark:border-slate-700 dark:bg-[#0F1E36] dark:text-sky-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'chat' && (
          <FreelancerAIChat messages={messages} sending={sending} loading={loading} onSend={handleSendChat} />
        )}
        {tab === 'analysis' && (
          <FreelancerProjectAnalysis
            analysis={analysis}
            running={runningAnalysis}
            onRunAnalysis={handleRunAnalysis}
          />
        )}
        {tab === 'plan' && (
          <FreelancerTechnicalPlan
            plan={plan}
            generating={generatingPlan}
            saving={savingPlan}
            onGenerate={handleGeneratePlan}
            onSave={handleSavePlan}
          />
        )}
        {tab === 'communication' && (
          <FreelancerAIRecommendations
            questionsDraft={questionsDraft}
            chatSummary={chatSummary}
            updateDraft={updateDraft}
            loadingQuestions={loadingQuestions}
            loadingSummary={loadingSummary}
            loadingUpdate={loadingUpdate}
            onPrepareQuestions={handlePrepareQuestions}
            onSummarizeChat={handleSummarizeChat}
            onDraftUpdate={handleDraftUpdate}
          />
        )}
      </div>
    </PortalLayout>
  );
}
