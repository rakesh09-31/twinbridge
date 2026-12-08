import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { AgentStatusIndicator } from '../components/dual-agent/AgentStatusIndicator';
import { DualAgentConversation } from '../components/dual-agent/DualAgentConversation';
import { DualAgentSummary } from '../components/dual-agent/DualAgentSummary';
import { HumanApprovalPanel } from '../components/dual-agent/HumanApprovalPanel';
import { ProjectConflictPanel } from '../components/dual-agent/ProjectConflictPanel';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import {
  detectDualAgentConflicts,
  fetchDualAgentOverview,
  fetchDualAgentSummary,
  postDualAgentMessage,
  resolveDualAgentConflict,
  reviewDualAgentProposal,
  runDualAgentExchange,
} from '../services/api';
import type { DualAgentOverviewResponse, DualAgentSummaryData } from '../types/dualAgent';

export function DualAgentCommunicationPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { session, role } = useAuth();
  const portalRole = role === 'freelancer' ? 'freelancer' : 'client';

  const [overview, setOverview] = useState<DualAgentOverviewResponse | null>(null);
  const [summary, setSummary] = useState<DualAgentSummaryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [sending, setSending] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    if (!session?.access_token || !projectId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchDualAgentOverview(session.access_token, projectId);
      setOverview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Dual-Agent coordination.');
    } finally {
      setLoading(false);
    }
  }, [projectId, session?.access_token]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleRunExchange = async (topic: string) => {
    if (!session?.access_token || !projectId) return;
    setRunning(true);
    setError(null);
    try {
      const res = await runDualAgentExchange(session.access_token, projectId, topic);
      if (!res.ai_available) {
        setError(`Dual-Agent run stopped: ${res.stop_reason}`);
      }
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dual-Agent exchange failed.');
    } finally {
      setRunning(false);
    }
  };

  const handlePostTopic = async (content: string) => {
    if (!session?.access_token || !projectId) return;
    setSending(true);
    setError(null);
    try {
      await postDualAgentMessage(session.access_token, projectId, content);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post coordination note.');
    } finally {
      setSending(false);
    }
  };

  const handleDetectConflicts = async () => {
    if (!session?.access_token || !projectId) return;
    setDetecting(true);
    setError(null);
    try {
      const res = await detectDualAgentConflicts(session.access_token, projectId);
      if (!res.ai_available && res.error) setError(res.error);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Conflict detection failed.');
    } finally {
      setDetecting(false);
    }
  };

  const handleResolveConflict = async (
    conflictId: string,
    status: 'resolved' | 'rejected' | 'escalated',
    decision: string,
  ) => {
    if (!session?.access_token) return;
    await resolveDualAgentConflict(session.access_token, conflictId, status, decision);
    await loadOverview();
  };

  const handleReviewProposal = async (
    proposalId: string,
    decision: 'approved' | 'rejected' | 'needs_clarification',
    note: string,
  ) => {
    if (!session?.access_token) return;
    await reviewDualAgentProposal(session.access_token, proposalId, decision, note);
    await loadOverview();
  };

  const handleGenerateSummary = async () => {
    if (!session?.access_token || !projectId) return;
    setLoadingSummary(true);
    setError(null);
    try {
      const res = await fetchDualAgentSummary(session.access_token, projectId);
      if (!res.ai_available && res.error) {
        setError(res.error);
        return;
      }
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate summary.');
    } finally {
      setLoadingSummary(false);
    }
  };

  return (
    <PortalLayout
      portalRole={portalRole}
      title={`Dual-Agent Engine — ${overview?.project.title || overview?.project.project_title || 'Project'}`}
      subtitle="Bounded coordination between Client AI Twin and Freelancer AI Assistant with explicit human approvals."
      action={
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 px-3 py-1.5 text-xs font-semibold text-[#0F294A] dark:border-slate-700 dark:text-sky-200"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      }
    >
      {loading && !overview ? (
        <div className="flex items-center gap-2 py-12 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading Dual-Agent Communication Engine...
        </div>
      ) : (
        <div className="space-y-6">
          {overview && (
            <AgentStatusIndicator
              aiHealth={overview.ai_health}
              conversation={overview.conversation}
              maxExchanges={overview.limits.max_exchanges_per_run}
            />
          )}

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
              {error}
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
              <DualAgentConversation
                messages={overview?.messages ?? []}
                running={running}
                sending={sending}
                onRunExchange={handleRunExchange}
                onPostTopic={handlePostTopic}
              />
              <DualAgentSummary
                summary={summary}
                loading={loadingSummary}
                onGenerate={handleGenerateSummary}
              />
            </div>

            <aside className="space-y-6">
              <HumanApprovalPanel
                proposals={overview?.proposals ?? []}
                viewerRole={overview?.viewer_role ?? portalRole}
                onReview={handleReviewProposal}
              />
              <ProjectConflictPanel
                conflicts={overview?.conflicts ?? []}
                detecting={detecting}
                onDetect={handleDetectConflicts}
                onResolve={handleResolveConflict}
              />
            </aside>
          </div>
        </div>
      )}
    </PortalLayout>
  );
}
