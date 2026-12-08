import type { AiModelHealthResponse } from './aiTwin';

export interface FreelancerSuggestedTask {
  title: string;
  description: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  estimated_complexity: 'low' | 'medium' | 'high';
  dependencies: string[];
  required_skills: string[];
  expected_outcome: string;
}

export interface FreelancerAiStructuredMetadata {
  response_text?: string;
  intent?: string;
  orvyn_intent?: string;
  streamed?: boolean;
  confidence?: number;
  project_summary?: string;
  supporting_fact_ids?: string[];
  confirmed_requirements?: string[];
  recommendations?: string[];
  technical_risks?: string[];
  missing_information?: string[];
  clarification_questions?: string[];
  suggested_tasks?: FreelancerSuggestedTask[];
  requires_human_action?: boolean;
  action_reason?: string | null;
  is_discovery_question?: boolean;
  discovery_question?: string | null;
  discovery_question_category?: string | null;
  error?: string | null;
}

export interface FreelancerAiMessage {
  id: string;
  conversation_id: string;
  project_id?: string | null;
  sender_role: 'freelancer' | 'freelancer_ai_assistant';
  content: string;
  model_name?: string | null;
  status: 'completed' | 'ai_unavailable' | 'error';
  metadata?: FreelancerAiStructuredMetadata | null;
  created_at: string;
}

export interface FreelancerAiConversation {
  id: string;
  freelancer_id: string;
  project_id?: string | null;
  title: string;
  updated_at: string;
}

export interface FreelancerProjectSummaryCard {
  id: string;
  title?: string;
  project_title?: string;
  description?: string;
  status: string;
  target_deadline?: string | null;
  budget_min?: number | null;
  budget_max?: number | null;
  currency?: string;
  invitation_status?: string;
}

export interface FreelancerAiOverviewResponse {
  assistant_name: string;
  freelancer: {
    id: string;
    full_name?: string | null;
    username?: string | null;
    primary_skill?: string | null;
  };
  ai_health: AiModelHealthResponse;
  installed_models: string[];
  projects: {
    active: FreelancerProjectSummaryCard[];
    pending_invitations: FreelancerProjectSummaryCard[];
    completed: FreelancerProjectSummaryCard[];
    upcoming_deadlines: Array<{
      project_id: string;
      title: string;
      target_deadline: string;
      status?: string;
    }>;
    requiring_attention: FreelancerProjectSummaryCard[];
  };
  productivity: {
    requirements_analyzed_count: number;
    technical_plans_count: number;
    pending_questions_count: number;
  };
  recent_conversations: FreelancerAiConversation[];
}

export interface FreelancerProjectAnalysisData {
  project_summary: string;
  main_objectives: string[];
  client_confirmed_requirements: string[];
  functional_requirements: string[];
  technical_requirements: string[];
  suggested_implementation_approach: string;
  recommended_technologies: string[];
  required_skills: string[];
  development_complexity: 'low' | 'medium' | 'high' | 'very_high';
  potential_technical_risks: string[];
  missing_information: string[];
  questions_to_ask_client: string[];
  suggested_milestones: string[];
  testing_recommendations: string[];
  confidence: number;
}

export interface FreelancerPlanPhase {
  phase_number: number;
  phase_name: string;
  tasks: FreelancerSuggestedTask[];
}

export interface FreelancerTechnicalPlanRecord {
  id: string;
  project_id: string;
  title: string;
  project_understanding: string;
  phases: FreelancerPlanPhase[];
  is_freelancer_approved: boolean;
  status: 'draft' | 'approved' | 'outdated';
  model_name?: string | null;
  updated_at?: string;
}

export interface FreelancerQuestionGroup {
  topic: string;
  why_needed: string;
  questions: string[];
}

export interface FreelancerClientQuestionsDraft {
  topic_groups: FreelancerQuestionGroup[];
  draft_message: string;
  is_ai_generated_draft: boolean;
}

export interface FreelancerChatSummaryDraft {
  summary: string;
  client_instructions: string[];
  unresolved_questions: string[];
  action_items: string[];
  is_ai_generated_draft: boolean;
}

export interface FreelancerUpdateDraft {
  summary: string;
  draft_message: string;
  is_ai_generated_draft: boolean;
}

export interface FreelancerAiMemoryRecord {
  id: string;
  project_id?: string | null;
  memory_category:
    | 'personal_preference'
    | 'project_context'
    | 'ai_recommendation'
    | 'approved_plan'
    | 'project_summary'
    | 'unresolved_question'
    | 'outdated';
  title: string;
  content: string;
  is_freelancer_approved: boolean;
  is_outdated: boolean;
  updated_at: string;
}
