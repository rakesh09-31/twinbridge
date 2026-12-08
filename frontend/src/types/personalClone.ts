export type PersonalMemoryCategoryKey =
  | 'personal_preferences'
  | 'professional_skills'
  | 'interests'
  | 'communication_style'
  | 'working_style'
  | 'technical_preferences'
  | 'project_preferences'
  | 'decision_history'
  | 'likes_and_dislikes'
  | 'feedback_and_corrections';

export interface PersonalCloneProfile {
  owner_user_id: string;
  owner_role: 'client' | 'freelancer';
  ai_name: string;
  communication_style: string;
  preferred_response_length: 'concise' | 'balanced' | 'detailed' | string;
  preferred_tone: 'professional' | 'balanced' | 'casual' | string;
  preferred_language: string;
  preferred_working_hours: string;
  personal_preferences?: {
    highlights?: string[];
    technical?: string[];
  };
  decision_patterns?: {
    recent_decisions?: string[];
  };
}

export interface UnifiedPersonalMemory {
  id: string;
  owner_user_id: string;
  owner_role: 'client' | 'freelancer';
  project_id: string | null;
  memory_category: PersonalMemoryCategoryKey;
  memory_category_label: string;
  raw_category: string;
  title: string;
  memory_content: string;
  content: string;
  source_type: string;
  source_conversation_id?: string | null;
  source_message_id?: string | null;
  evidence: string;
  confidence: number;
  confirmation_status: 'confirmed' | 'unconfirmed' | 'rejected';
  is_confirmed: boolean;
  privacy_status: 'private' | 'project_shareable';
  is_shareable: boolean;
  memory_status?: string;
  memory_scope?: 'temporary_project' | 'permanent_personal' | 'project_design' | 'general_habit' | string;
  requires_conflict_resolution?: boolean;
  observation_count: number;
  conflict_with_memory_id?: string | null;
  created_at?: string;
  updated_at?: string;
  last_observed_at?: string;
}

export interface PersonalCloneLearningEvent {
  id: string;
  owner_user_id: string;
  owner_role: 'client' | 'freelancer';
  project_id?: string | null;
  source_type: string;
  evidence: string;
  extracted_category: string;
  signal_polarity: 'positive' | 'negative' | 'neutral';
  confidence: number;
  memory_id?: string | null;
  created_at: string;
}

export interface PendingInvestigationQuestion {
  category: string;
  question: string;
}

export interface ReferenceAnalysisResponse {
  accessible: boolean;
  error?: string | null;
  analysis: Record<string, unknown>;
  proposed_memories: UnifiedPersonalMemory[];
}

export interface PersonalCloneOverviewResponse {
  owner_user_id: string;
  owner_role: 'client' | 'freelancer';
  profile: PersonalCloneProfile;
  categories: Array<{ key: PersonalMemoryCategoryKey; label: string }>;
  memories: UnifiedPersonalMemory[];
  confirmed: UnifiedPersonalMemory[];
  unconfirmed: UnifiedPersonalMemory[];
  project_derived?: UnifiedPersonalMemory[];
  discovery: {
    status: 'active' | 'paused' | 'stopped';
    progress_percent: number;
    completed_categories_count: number;
    total_categories: number;
    missing_categories: string[];
    pending_questions?: PendingInvestigationQuestion[];
  };
  last_learning_activity?: PersonalCloneLearningEvent | null;
  learning_events: PersonalCloneLearningEvent[];
}
