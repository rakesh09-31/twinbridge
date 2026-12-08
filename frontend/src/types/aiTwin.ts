export interface AiModelHealthResponse {
  provider: string;
  configured_model: string;
  ollama_status: 'reachable' | 'unavailable';
  model_available: boolean;
  error_message?: string | null;
}

export interface OllamaHealthStatus {
  available: boolean;
  ollama_status?: 'reachable' | 'unavailable';
  configured_model: string;
  installed_models: string[];
  error?: string | null;
}

export interface AiTwinStructuredMetadata {
  response_text?: string;
  intent?: string;
  orvyn_intent?: string;
  streamed?: boolean;
  confidence?: number;
  supporting_fact_ids?: string[];
  missing_information?: string[];
  suggestions?: string[];
  requires_client_approval?: boolean;
  approval_reason?: string | null;
  is_discovery_question?: boolean;
  discovery_question?: string | null;
  discovery_question_category?: string | null;
  discovery_control_action?: 'none' | 'start' | 'pause' | 'resume' | 'stop';
  error?: string | null;
}

export type DiscoveryModeStatus = 'active' | 'paused' | 'stopped';

export interface DiscoveryProgressInfo {
  status: DiscoveryModeStatus;
  progress_percent: number;
  completed_categories_count: number;
  total_categories: number;
  answered_categories?: string[];
  missing_categories: string[];
  last_question_category?: string | null;
  last_question_text?: string | null;
}

export interface ClientAiMessage {
  id: string;
  conversation_id: string;
  sender_role: 'client' | 'client_ai_twin';
  content: string;
  model_name?: string | null;
  status: 'completed' | 'ai_unavailable' | 'error';
  metadata?: AiTwinStructuredMetadata | null;
  created_at: string;
}

export interface ClientAiConversation {
  id: string;
  project_id: string;
  title: string;
  updated_at: string;
}

export interface ClientAiSuggestion {
  id: string;
  title: string;
  problem_addressed: string;
  recommended_solution: string;
  estimated_complexity: string;
  status: 'pending' | 'approved' | 'rejected' | 'superseded' | string;
}

export interface ClientAiApproval {
  id: string;
  approval_type: string;
  summary: string;
  status: 'pending' | 'approved' | 'rejected' | 'changes_requested' | string;
}

export interface ClientAiOverviewResponse {
  assistant_name: string;
  client_id: string;
  projects: Array<{ id: string; project_title: string; status: string }>;
  pending_approvals_count: number;
  ollama: OllamaHealthStatus;
}

export interface ClientAiProjectDashboardResponse {
  assistant_name: string;
  project: { id: string; project_title: string; description: string; status: string };
  memories: Array<{ id: string; memory_type: string; content: string; is_confirmed: boolean }>;
  requirements: Array<{ id: string; title: string; description: string; status: string }>;
  suggestions: ClientAiSuggestion[];
  approvals: ClientAiApproval[];
  conversations: ClientAiConversation[];
}

export interface NdjsonStreamChunk<
  TMessage = ClientAiMessage,
  TConversation = ClientAiConversation,
> {
  assistant?: string;
  twinbridge_role?: string;
  intent?: string;
  badge?: string;
  color?: string;
  model?: string;
  content: string;
  done: boolean;
  full_text?: string;
  latency_ms?: number;
  ai_available?: boolean;
  error?: string | null;
  conversation?: TConversation;
  user_message?: TMessage | null;
  ai_message?: TMessage | null;
  discovery?: DiscoveryProgressInfo;
  discovery_state?: import('./clientWorkspace').ProjectDiscoveryState;
  project_brief?: import('./clientWorkspace').StructuredProjectBrief | null;
}

export interface OrvynPlanResponse {
  ai_available: boolean;
  model: string;
  agent_id: string;
  agent_name: string;
  plan: string;
  steps: Array<{ step: number; name: string; status: string; duration_ms?: number }>;
  total_time_ms: number;
  error?: string | null;
}

export interface OrvynDelegateResponse {
  ai_available: boolean;
  model: string;
  agent_id: string;
  agent_name: string;
  result: string;
  steps: Array<{ step: number; agent_id?: string; name: string; status: string; duration_ms?: number }>;
  total_time_ms: number;
  code_validation?: { has_python?: boolean; syntax_valid?: boolean | null; snippet_count?: number };
  error?: string | null;
}
