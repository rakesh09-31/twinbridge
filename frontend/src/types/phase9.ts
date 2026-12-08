export type AutonomyLevel = 0 | 1 | 2 | 3;

export type ProposalCategory =
  | 'project_requirement'
  | 'scope_change'
  | 'budget_change'
  | 'deadline_change'
  | 'design_proposal'
  | 'technical_proposal'
  | 'milestone_change'
  | 'project_deliverable'
  | 'ai_recommendation';

export type ProposalApprovalStatus =
  | 'draft'
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'changes_requested'
  | 'cancelled';

export interface ProjectProposalRecord {
  id: string;
  project_id: string;
  title: string;
  description: string;
  category: ProposalCategory;
  created_by?: string | null;
  created_by_identity: string;
  previous_value?: unknown;
  proposed_value?: unknown;
  version: number;
  approval_status: ProposalApprovalStatus;
  required_approver: 'client' | 'freelancer' | 'both';
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  review_comments?: string | null;
  created_at: string;
}

export interface ProjectDecisionVersionRecord {
  id: string;
  project_id: string;
  proposal_id?: string | null;
  entity_type: string;
  version_number: number;
  previous_value?: unknown;
  proposed_value?: unknown;
  final_approved_value: unknown;
  responsible_actor: string;
  approved_by: string;
  reason: string;
  created_at: string;
}

export interface ProjectSyncStateRecord {
  project_id: string;
  client_ai_status?: string;
  freelancer_ai_status?: string;
  dual_agent_status?: string;
  sync_status: 'synced' | 'pending' | 'syncing' | 'failed';
  last_synced_at?: string | null;
  last_error?: string | null;
  sync_snapshot?: Record<string, Array<Record<string, unknown>>>;
}

export interface ProjectAutonomySettingsRecord {
  project_id: string;
  autonomy_level: AutonomyLevel;
  allowed_automated_actions: string[];
}

export interface AiActionAuditLogRecord {
  id: string;
  agent_identity: string;
  action_category: string;
  action_description: string;
  autonomy_level: AutonomyLevel;
  execution_status: string;
  created_at: string;
}
