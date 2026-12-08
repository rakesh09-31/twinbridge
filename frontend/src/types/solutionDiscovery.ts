export type DiscoveryCategory =
  | 'similar_websites'
  | 'ui_ux_design'
  | 'dev_tools_platforms'
  | 'frontend_backend_tech'
  | 'ai_models_tools'
  | 'apis_integrations'
  | 'open_source'
  | 'implementation_architecture'
  | 'competitors_market';

export const DISCOVERY_CATEGORY_OPTIONS: Array<{ id: DiscoveryCategory; label: string }> = [
  { id: 'similar_websites', label: 'Similar Websites & Apps' },
  { id: 'ui_ux_design', label: 'UI/UX & Design' },
  { id: 'dev_tools_platforms', label: 'Dev Tools & Platforms' },
  { id: 'frontend_backend_tech', label: 'Frontend & Backend Tech' },
  { id: 'ai_models_tools', label: 'AI Models & Tools' },
  { id: 'apis_integrations', label: 'APIs & Integrations' },
  { id: 'open_source', label: 'Open-Source Projects' },
  { id: 'implementation_architecture', label: 'Architecture Approaches' },
  { id: 'competitors_market', label: 'Competitor & Market' },
];

export interface DiscoveryHealth {
  status: string;
  search_provider: string;
  is_live_web_configured: boolean;
  ollama_available: boolean;
  ollama_model: string;
  message: string;
}

export interface DiscoverySessionRecord {
  id: string;
  project_id: string;
  initiated_by: string;
  initiated_by_role: 'client' | 'freelancer';
  problem_statement: string;
  selected_categories: DiscoveryCategory[];
  generated_queries: Array<{ category: string; query: string }>;
  search_provider: string;
  is_live_web_verified: boolean;
  provider_status: string;
  summary: string;
  status: string;
  created_at: string;
}

export interface DiscoveryDeepAnalysis {
  summary: string;
  fit_score: number;
  strengths: string[];
  risks_and_limitations: string[];
  integration_steps: string[];
  complexity_level: 'low' | 'medium' | 'high';
  estimated_effort: string;
  dependencies: string[];
}

export interface DiscoveryResultRecord {
  id: string;
  session_id: string;
  project_id: string;
  category: DiscoveryCategory;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  source_provider: string;
  is_live_web_verified: boolean;
  relevance_score: number;
  why_relevant: string;
  pros: string[];
  cons: string[];
  complexity_level: 'low' | 'medium' | 'high';
  estimated_effort: string;
  dependencies: string[];
  ai_analysis: {
    model?: string;
    verified_mode?: string;
    deep_evaluation?: DiscoveryDeepAnalysis;
  };
  metadata: Record<string, unknown>;
  is_bookmarked?: boolean;
  created_at: string;
}

export interface DiscoveryRecommendationRecord {
  id: string;
  session_id: string;
  project_id: string;
  category: string;
  title: string;
  summary: string;
  recommended_stack: string[];
  tradeoffs: string;
  is_live_web_verified: boolean;
  confidence: number;
  created_at: string;
}

export interface DiscoverySearchResponse {
  session: DiscoverySessionRecord;
  results: DiscoveryResultRecord[];
  recommendations: DiscoveryRecommendationRecord[];
  notice: string;
}
