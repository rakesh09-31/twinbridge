export interface ConnectedFreelancerItem {
  freelancer_id: string;
  full_name: string;
  username: string;
  avatar_url: string | null;
  primary_skill: string;
  skills: string[];
  project_id: string;
  project_title: string;
  project_status: string;
  connection_status: 'connected' | 'offline';
  conversation_id: string | null;
  has_messages?: boolean;
  last_message_preview: string;
  last_message_at: string;
  unread_count: number;
}

export interface StructuredProjectBrief {
  project: string;
  business: string;
  business_type?: string;
  objective: string;
  features: string[];
  required_pages?: string[];
  payment_requirements?: string;
  design_preferences: string;
  brand_colours?: string;
  budget: string;
  deadline: string;
  pending_questions: string[];
  confirmed_by_client: boolean;
  note?: string;
}

export interface ProjectDiscoveryState {
  project_id: string;
  freelancer_id: string;
  freelancer_name?: string;
  intent: string;
  project_detected: boolean;
  project_category: string;
  project_label: string;
  collected: Record<string, unknown>;
  missing_requirements: string[];
  questions_asked: Array<{ slot: string; question: string }>;
  discovery_stage: 'idle' | 'collecting' | 'brief_ready' | 'brief_confirmed' | 'stopped' | string;
  brief_ready: boolean;
  brief_confirmed: boolean;
  discovery_stopped: boolean;
  pending_slot?: string | null;
  project_brief?: StructuredProjectBrief | null;
  turn_count: number;
  updated_at?: string;
}

export interface ClientToFreelancerAiResponse {
  available: boolean;
  sender_agent: 'freelancer_ai_assistant';
  ai_generated: boolean;
  model?: string;
  freelancer_name: string;
  reply: string;
  intent?: string;
  discovery_state?: ProjectDiscoveryState;
  project_brief?: StructuredProjectBrief | null;
  error?: string | null;
}

export interface FreelancerAiClientConversationResponse {
  conversation: { id: string; title?: string; updated_at?: string } | null;
  messages: Array<{
    id: string;
    sender_type: string;
    content: string;
    created_at?: string;
    metadata?: Record<string, unknown>;
  }>;
  discovery_state: ProjectDiscoveryState;
  project_brief?: StructuredProjectBrief | null;
  freelancer_name?: string;
}

export interface ClientMemoryFact {
  id: string;
  project_id: string | null;
  client_id: string;
  memory_type: string;
  source_type: string;
  content: string;
  is_confirmed: boolean;
  is_shareable_with_freelancer: boolean;
  knowledge_category?: string;
  evidence?: string;
  confidence?: number;
  privacy_status?: 'private' | 'project_shareable';
  created_at: string;
}

export interface NetworkStoryItem {
  id: string;
  author_id: string;
  caption: string;
  media_path?: string | null;
  media_type: 'text' | 'image' | 'video';
  media_url?: string | null;
  viewed_by_me: boolean;
  expires_at: string;
  created_at: string;
  author: {
    id: string;
    full_name: string;
    username: string;
    avatar_url?: string | null;
    primary_skill?: string;
  };
}

export interface StoryHighlightItem {
  id: string;
  highlight_id: string;
  story_id?: string | null;
  caption: string;
  media_path?: string | null;
  media_type: 'text' | 'image' | 'video';
  media_url?: string | null;
  original_created_at: string;
  created_at: string;
}

export interface StoryHighlightCollection {
  id: string;
  owner_id: string;
  title: string;
  cover_url?: string | null;
  created_at: string;
  updated_at: string;
  items: StoryHighlightItem[];
}
