import type { AiModelHealthResponse } from './aiTwin';

export type DualAgentSender = 'client_ai_twin' | 'freelancer_ai_assistant' | 'system';

export interface DualAgentConversationRecord {
  id: string;
  project_id: string;
  status: 'active' | 'awaiting_clarification' | 'awaiting_human_approval' | 'completed' | 'halted_limit' | 'error';
  exchange_count: number;
  model_call_count: number;
  last_summary?: string | null;
  updated_at: string;
}

export interface DualAgentMessageRecord {
  id: string;
  project_id: string;
  conversation_id: string;
  sender_agent: DualAgentSender;
  receiver_agent: string;
  message_type: string;
  message_content: string;
  intent: string;
  confidence: number;
  supporting_fact_ids: string[];
  missing_information: string[];
  clarification_questions: string[];
  technical_recommendations: string[];
  detected_conflicts: string[];
  approval_required: boolean;
  approval_status: string;
  created_at: string;
}

export interface DualAgentConflictRecord {
  id: string;
  project_id: string;
  conflict_category: string;
  description: string;
  related_entity_label?: string | null;
  client_ai_position: string;
  freelancer_ai_position: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  suggested_resolution: string;
  resolution_status: 'open' | 'awaiting_client' | 'awaiting_freelancer' | 'resolved' | 'rejected' | 'escalated';
  human_decision?: string | null;
  decided_by?: string | null;
  decided_at?: string | null;
  created_at: string;
}

export interface DualAgentProposalRecord {
  id: string;
  project_id: string;
  proposed_by_agent: 'client_ai_twin' | 'freelancer_ai_assistant';
  proposal_type: string;
  title: string;
  details: string;
  reasoning_summary: string;
  supporting_fact_ids: string[];
  required_reviewer_role: 'client' | 'freelancer' | 'both';
  approval_status: 'draft' | 'pending_review' | 'approved' | 'rejected' | 'needs_clarification' | 'superseded';
  reviewed_by?: string | null;
  review_note?: string | null;
  reviewed_at?: string | null;
  created_at: string;
}

export interface DualAgentSummaryData {
  summary: string;
  key_agreements: string[];
  open_clarifications: string[];
  detected_conflicts: string[];
  next_human_actions: string[];
}

export interface DualAgentOverviewResponse {
  project: { id: string; title?: string; project_title?: string; status: string };
  viewer_role: 'client' | 'freelancer';
  ai_health: AiModelHealthResponse;
  conversation: DualAgentConversationRecord | null;
  messages: DualAgentMessageRecord[];
  conflicts: DualAgentConflictRecord[];
  proposals: DualAgentProposalRecord[];
  limits: {
    max_exchanges_per_run: number;
    max_model_calls_per_run: number;
    low_confidence_threshold: number;
  };
}
