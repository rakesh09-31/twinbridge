export interface HealthStatusResponse {
  status: string;
  service: string;
  version: string;
  environment: string;
  timestamp: string;
  phase: string;
}

export interface HealthCheckResult {
  data: HealthStatusResponse;
  latencyMs: number;
}

export interface SupabaseHealthResponse {
  status: string;
  connected: boolean;
  configured: boolean;
  project_host: string | null;
  auth_service: string | null;
  auth_version: string | null;
  latency_ms: number | null;
  message: string;
}
