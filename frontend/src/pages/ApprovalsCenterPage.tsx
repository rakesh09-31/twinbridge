import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, History, Loader2, Plus, RefreshCw, ShieldCheck, Sliders, X } from 'lucide-react';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import {
  createGovernanceProposal,
  exploreFreelancerProjects,
  fetchAiAuditLogs,
  fetchGovernanceApprovals,
  fetchProjectAutonomy,
  fetchProjectDecisions,
  fetchProjects,
  fetchProjectSyncState,
  reviewGovernanceProposal,
  triggerProjectSync,
  updateProjectAutonomy,
} from '../services/api';
import type {
  AiActionAuditLogRecord,
  AutonomyLevel,
  ProjectAutonomySettingsRecord,
  ProjectDecisionVersionRecord,
  ProjectProposalRecord,
  ProjectSyncStateRecord,
  ProposalCategory,
} from '../types/phase9';
import type { ExploreProjectItem, Project } from '../types/portal';
import { formatDateShort } from '../utils/format';

type CenterTab = 'approvals' | 'sync' | 'history' | 'autonomy';

const AUTONOMY_LEVELS: Array<{ level: AutonomyLevel; name: string; desc: string }> = [
  { level: 0, name: 'Level 0 — Advisory', desc: 'AI can analyze and recommend only. No changes are applied.' },
  { level: 1, name: 'Level 1 — Draft (Default)', desc: 'AI prepares proposals, plans, and messages. Human review is mandatory.' },
  { level: 2, name: 'Level 2 — Approved Automation', desc: 'AI can run reversible sync/summary actions you explicitly allow. Critical decisions still require approval.' },
  { level: 3, name: 'Level 3 — Restricted', desc: 'AI cannot initiate actions and responds only when explicitly requested.' },
];

const CATEGORIES: ProposalCategory[] = [
  'project_requirement',
  'scope_change',
  'budget_change',
  'deadline_change',
  'design_proposal',
  'technical_proposal',
  'milestone_change',
  'project_deliverable',
  'ai_recommendation',
];

export function ApprovalsCenterPage() {
  const { session, role } = useAuth();
  const portalRole = role === 'freelancer' ? 'freelancer' : 'client';

  const [tab, setTab] = useState<CenterTab>('approvals');
  const [projects, setProjects] = useState<Array<Project | ExploreProjectItem>>([]);
  const [projectId, setProjectId] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('pending');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const [proposals, setProposals] = useState<ProjectProposalRecord[]>([]);
  const [syncState, setSyncState] = useState<ProjectSyncStateRecord | null>(null);
  const [decisions, setDecisions] = useState<ProjectDecisionVersionRecord[]>([]);
  const [autonomy, setAutonomy] = useState<ProjectAutonomySettingsRecord | null>(null);
  const [auditLogs, setAuditLogs] = useState<AiActionAuditLogRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  // Create proposal state
  const [showNew, setShowNew] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newCat, setNewCat] = useState<ProposalCategory>('project_requirement');

  useEffect(() => {
    if (!session?.access_token) return;
    if (portalRole === 'client') {
      void fetchProjects(session.access_token)
        .then((rows) => {
          setProjects(rows);
          if (rows.length > 0) setProjectId(rows[0].id);
        })
        .catch(() => {});
    } else {
      void exploreFreelancerProjects(session.access_token, { myWorkOnly: true })
        .then((rows) => {
          const accepted = rows.filter((r) => r.invitation_status === 'accepted');
          setProjects(accepted);
          if (accepted.length > 0) setProjectId(accepted[0].id);
        })
        .catch(() => {});
    }
  }, [portalRole, session?.access_token]);

  const loadAll = useCallback(async () => {
    if (!session?.access_token || !projectId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [appRes, syncRes, decRes, autRes, audRes] = await Promise.all([
        fetchGovernanceApprovals(session.access_token, projectId, { status: statusFilter, category: categoryFilter }),
        fetchProjectSyncState(session.access_token, projectId),
        fetchProjectDecisions(session.access_token, projectId),
        fetchProjectAutonomy(session.access_token, projectId),
        fetchAiAuditLogs(session.access_token, projectId),
      ]);
      setProposals(appRes.proposals);
      setSyncState(syncRes.sync_state);
      setDecisions(decRes.decisions);
      setAutonomy(autRes.autonomy);
      setAuditLogs(audRes.audit_logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load governance workspace.');
    } finally {
      setLoading(false);
    }
  }, [categoryFilter, projectId, session?.access_token, statusFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateProposal = async (e: FormEvent) => {
    e.preventDefault();
    if (!session?.access_token || !projectId) return;
    setBusy(true);
    setError(null);
    try {
      await createGovernanceProposal(session.access_token, projectId, {
        title: newTitle.trim(),
        description: newDesc.trim(),
        category: newCat,
        required_approver: newCat === 'technical_proposal' ? 'client' : 'client',
      });
      setNewTitle('');
      setNewDesc('');
      setShowNew(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit proposal.');
    } finally {
      setBusy(false);
    }
  };

  const handleReview = async (
    proposal: ProjectProposalRecord,
    decision: 'approved' | 'rejected' | 'changes_requested',
  ) => {
    if (!session?.access_token) return;
    setBusy(true);
    setError(null);
    try {
      await reviewGovernanceProposal(
        session.access_token,
        proposal.id,
        decision,
        reviewNotes[proposal.id] || '',
        proposal.version,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    if (!session?.access_token || !projectId) return;
    setBusy(true);
    setError(null);
    try {
      await triggerProjectSync(session.access_token, projectId, true);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Synchronization failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAutonomyChange = async (level: AutonomyLevel) => {
    if (!session?.access_token || !projectId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await updateProjectAutonomy(
        session.access_token,
        projectId,
        level,
        level === 2 ? ['sync_context', 'stage_summary'] : [],
      );
      setAutonomy(res.autonomy);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update autonomy level.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PortalLayout
      portalRole={portalRole}
      title="Approvals & Sync Center"
      subtitle="Human-gated proposals, AI synchronization, versioned decision history, and autonomy controls."
      action={
        <div className="flex items-center gap-2">
          <select
            aria-label="Select Project"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="rounded-full border border-[#242424] bg-[#151515] px-3 py-1.5 text-xs text-white"
          >
            {projects.length === 0 ? (
              <option value="">No authorized projects</option>
            ) : (
              projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_title}
                </option>
              ))
            )}
          </select>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#242424] bg-[#151515] text-white"
            aria-label="Refresh"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      }
    >
      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['approvals', 'Approvals', ShieldCheck],
            ['sync', 'Synchronization', RefreshCw],
            ['history', 'Decision History', History],
            ['autonomy', 'Autonomy & Audit', Sliders],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              tab === key
                ? 'tb-hero-gradient text-white'
                : 'border border-[#242424] bg-[#101010] text-[#A5A5A5] hover:text-white'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {!projectId ? (
        <div className="rounded-2xl border border-dashed border-[#242424] bg-[#101010] p-8 text-center text-xs text-[#A5A5A5]">
          Create or accept a project first to manage approvals, synchronization, and autonomy settings.
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center py-12 text-xs text-[#A5A5A5]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading governance data...
        </div>
      ) : (
        <>
          {/* A. Approvals */}
          {tab === 'approvals' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#242424] bg-[#101010] p-3">
                <div className="flex flex-wrap gap-1.5">
                  {['pending', 'approved', 'rejected', 'changes_requested', 'all'].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`rounded-full px-3 py-1 text-[11px] font-semibold capitalize ${
                        statusFilter === st ? 'bg-[#B85CFF] text-white' : 'bg-[#151515] text-[#A5A5A5]'
                      }`}
                    >
                      {st.replace('_', ' ')}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="rounded-full border border-[#242424] bg-[#151515] px-3 py-1 text-[11px] text-white"
                  >
                    <option value="all">All Categories</option>
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setShowNew((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-full bg-[#EC45F5] px-3 py-1 text-[11px] font-bold text-white"
                  >
                    <Plus className="h-3 w-3" /> New Proposal
                  </button>
                </div>
              </div>

              {showNew && (
                <form onSubmit={(e) => void handleCreateProposal(e)} className="space-y-3 rounded-2xl border border-[#B85CFF]/40 bg-[#101010] p-4">
                  <h2 className="text-sm font-bold text-white">Submit Proposal for Approval</h2>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <input
                      required
                      minLength={2}
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="Proposal title"
                      className="rounded-xl border border-[#242424] bg-[#151515] px-3 py-2 text-xs text-white"
                    />
                    <select
                      value={newCat}
                      onChange={(e) => setNewCat(e.target.value as ProposalCategory)}
                      className="rounded-xl border border-[#242424] bg-[#151515] px-3 py-2 text-xs text-white"
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    required
                    minLength={2}
                    rows={3}
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="Describe the proposed change..."
                    className="w-full rounded-xl border border-[#242424] bg-[#151515] px-3 py-2 text-xs text-white"
                  />
                  <button type="submit" disabled={busy} className="tb-hero-gradient rounded-full px-4 py-2 text-xs font-bold text-white">
                    Submit Proposal
                  </button>
                </form>
              )}

              {proposals.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#242424] bg-[#101010] p-8 text-center text-xs text-[#A5A5A5]">
                  No proposals match the selected filters.
                </div>
              ) : (
                <div className="space-y-3">
                  {proposals.map((p) => {
                    const canApprove =
                      (p.approval_status === 'pending' || p.approval_status === 'changes_requested') &&
                      (p.required_approver === 'both' || p.required_approver === portalRole);
                    return (
                      <article key={p.id} className="rounded-2xl border border-[#242424] bg-[#101010] p-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-white">{p.title}</span>
                          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase">
                            <span className="rounded-full bg-[#B85CFF]/15 px-2 py-0.5 text-[#B85CFF]">
                              {p.category.replace(/_/g, ' ')}
                            </span>
                            <span className="rounded-full bg-[#151515] px-2 py-0.5 text-[#00C8F5]">
                              v{p.version} • {p.approval_status.replace('_', ' ')}
                            </span>
                          </div>
                        </div>
                        <p className="mt-1.5 text-[#A5A5A5]">{p.description}</p>
                        <p className="mt-1 text-[10px] text-[#A5A5A5]">
                          By {p.created_by_identity} • Required approver: {p.required_approver} • {formatDateShort(p.created_at)}
                        </p>
                        {p.review_comments && (
                          <p className="mt-1.5 text-[11px] text-emerald-300">Review note: {p.review_comments}</p>
                        )}
                        {canApprove && (
                          <div className="mt-3 space-y-2 border-t border-[#242424] pt-2.5">
                            <input
                              type="text"
                              value={reviewNotes[p.id] || ''}
                              onChange={(e) => setReviewNotes((prev) => ({ ...prev, [p.id]: e.target.value }))}
                              placeholder="Review comment..."
                              className="w-full rounded-xl border border-[#242424] bg-[#151515] px-3 py-1.5 text-[11px] text-white"
                            />
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleReview(p, 'approved')}
                                className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white"
                              >
                                <Check className="h-3 w-3" /> Approve
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleReview(p, 'changes_requested')}
                                className="rounded-full bg-amber-600 px-3 py-1 text-[11px] font-semibold text-white"
                              >
                                Request Changes
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleReview(p, 'rejected')}
                                className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-3 py-1 text-[11px] font-semibold text-white"
                              >
                                <X className="h-3 w-3" /> Reject
                              </button>
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* B. Synchronization */}
          {tab === 'sync' && (
            <div className="space-y-4 rounded-2xl border border-[#242424] bg-[#101010] p-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-white">Synchronization Status: {syncState?.sync_status || 'pending'}</h2>
                  <p className="text-[11px] text-[#A5A5A5]">
                    Last synced: {syncState?.last_synced_at ? new Date(syncState.last_synced_at).toLocaleString() : 'Never'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSyncNow()}
                  className="tb-hero-gradient rounded-full px-4 py-2 text-xs font-bold text-white"
                >
                  Synchronize Now
                </button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="rounded-xl border border-[#242424] bg-[#151515] p-3">
                  <p className="text-[#A5A5A5]">Client AI Twin</p>
                  <p className="mt-1 font-bold capitalize text-[#B85CFF]">{syncState?.client_ai_status || 'idle'}</p>
                </div>
                <div className="rounded-xl border border-[#242424] bg-[#151515] p-3">
                  <p className="text-[#A5A5A5]">Freelancer AI</p>
                  <p className="mt-1 font-bold capitalize text-[#00C8F5]">{syncState?.freelancer_ai_status || 'idle'}</p>
                </div>
                <div className="rounded-xl border border-[#242424] bg-[#151515] p-3">
                  <p className="text-[#A5A5A5]">Dual-Agent Engine</p>
                  <p className="mt-1 font-bold capitalize text-[#EC45F5]">{syncState?.dual_agent_status || 'idle'}</p>
                </div>
              </div>
              {syncState?.sync_snapshot && (
                <div className="grid gap-2 sm:grid-cols-3">
                  {Object.entries(syncState.sync_snapshot).map(([cat, list]) => (
                    <div key={cat} className="rounded-xl border border-[#242424] bg-[#151515] p-3">
                      <p className="capitalize text-[#A5A5A5]">{cat.replace(/_/g, ' ')}</p>
                      <p className="mt-1 text-base font-bold text-white">{Array.isArray(list) ? list.length : 0}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* C. Versioned Decision History */}
          {tab === 'history' && (
            <div className="space-y-3">
              {decisions.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#242424] bg-[#101010] p-8 text-center text-xs text-[#A5A5A5]">
                  No approved decision versions recorded yet.
                </div>
              ) : (
                decisions.map((d) => (
                  <article key={d.id} className="rounded-2xl border border-[#242424] bg-[#101010] p-4 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold capitalize text-[#B85CFF]">
                        {d.entity_type.replace(/_/g, ' ')} • v{d.version_number}
                      </span>
                      <span className="text-[10px] text-[#A5A5A5]">{formatDateShort(d.created_at)}</span>
                    </div>
                    <p className="mt-1 text-white">{d.reason}</p>
                    <p className="mt-1 text-[11px] text-[#00C8F5]">
                      Approved Value: {JSON.stringify(d.final_approved_value)}
                    </p>
                  </article>
                ))
              )}
            </div>
          )}

          {/* D. Autonomy Settings & Audit Log */}
          {tab === 'autonomy' && (
            <div className="space-y-4">
              <section className="space-y-3 rounded-2xl border border-[#242424] bg-[#101010] p-5">
                <h2 className="text-sm font-bold text-white">AI Autonomy Level</h2>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {AUTONOMY_LEVELS.map((item) => {
                    const active = (autonomy?.autonomy_level ?? 1) === item.level;
                    return (
                      <button
                        key={item.level}
                        type="button"
                        disabled={busy || portalRole !== 'client'}
                        onClick={() => void handleAutonomyChange(item.level)}
                        className={`rounded-2xl border p-3.5 text-left text-xs transition ${
                          active
                            ? 'border-[#B85CFF] bg-[#B85CFF]/15 text-white'
                            : 'border-[#242424] bg-[#151515] text-[#A5A5A5]'
                        }`}
                      >
                        <p className="font-bold text-white">{item.name}</p>
                        <p className="mt-1 text-[11px]">{item.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="space-y-2.5 rounded-2xl border border-[#242424] bg-[#101010] p-5 text-xs">
                <h2 className="text-sm font-bold text-white">AI Action Audit Log ({auditLogs.length})</h2>
                {auditLogs.length === 0 ? (
                  <p className="text-[#A5A5A5]">No AI actions logged yet.</p>
                ) : (
                  auditLogs.slice(0, 15).map((log) => (
                    <div key={log.id} className="rounded-xl border border-[#242424] bg-[#151515] p-3">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-bold text-[#B85CFF]">{log.agent_identity}</span>
                        <span className="text-[#00C8F5]">
                          L{log.autonomy_level} • {log.execution_status}
                        </span>
                      </div>
                      <p className="mt-1 text-white">{log.action_description}</p>
                    </div>
                  ))
                )}
              </section>
            </div>
          )}
        </>
      )}
    </PortalLayout>
  );
}
