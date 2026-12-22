import { env } from '../config/env';
import { fetchWithAuthRetry } from '../lib/authToken';
import type {
  AuthCapabilitiesResponse,
  AuthStatusResponse,
  BackendVerifiedUser,
  LoginApiResponse,
  ProfileUpdateInput,
  RegisterApiPayload,
  RegisterApiResponse,
  UsernameAvailabilityResponse,
  UserRole,
} from '../types/auth';
import type {
  ChatMessage,
  ConversationDetailResponse,
  ConversationSummary,
  MessagesPageResponse,
  UnreadCountsResponse,
  UploadedChatAttachmentDraft,
} from '../types/chat';
import type {
  ClientCompanyProfile,
  ClientDashboardResponse,
  ExploreProjectItem,
  FreelancerDashboardResponse,
  FreelancerSkill,
  InvitationStatus,
  Phase3Bucket,
  PortfolioItem,
  Project,
  ProjectAttachmentItem,
  ProjectCreateInput,
  ProjectDetailResponse,
  ProjectMember,
  ProjectRequirement,
  ProjectUpdateInput,
  RequirementPriority,
  SkillLevel,
  UploadedStorageObject,
} from '../types/portal';
import type {
  HealthCheckResult,
  HealthStatusResponse,
  SupabaseHealthResponse,
} from '../types/health';
import type {
  NotificationPreferences,
  UnifiedCommunicationsResponse,
  VoiceExtractedFact,
  VoiceMessageItem,
  WhatsAppStatusResponse,
} from '../types/communications';

export class ApiError extends Error {
  statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
  }
}

function getBaseUrl(): string {
  return env.apiBaseUrl.replace(/\/+$/, '');
}

function ensureBackendUrlConfigured(actionLabel: string): string {
  if (env.apiConfigError) {
    throw new ApiError(`${actionLabel}: ${env.apiConfigError}`);
  }
  return getBaseUrl();
}

async function parseJsonOrThrowHtmlError<T>(response: Response, path: string): Promise<T> {
  const ctype = (response.headers.get('content-type') || '').toLowerCase();
  if (!ctype.includes('application/json')) {
    throw new ApiError(
      `Unexpected non-JSON response from backend (${path}). Verify the unified /api route is active and returning JSON.`,
      response.status,
    );
  }
  return (await response.json()) as T;
}

function describeFetchFailure(endpoint: string, actionLabel: string, err: unknown): ApiError {
  const reason = err instanceof Error ? err.message : 'Network error';
  const targetOrigin =
    getBaseUrl() || (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
  return new ApiError(
    `${actionLabel} at ${endpoint} (${reason}). Check your network connection and verify ${targetOrigin || 'the TwinBridge API'} is reachable.`,
  );
}

function getHttpStatusFallback(status: number, endpoint: string, fallback401: string): string {
  if (status === 401) return fallback401;
  if (status === 403) return 'You are not authorized to access this resource.';
  if (status === 404) return `API endpoint not found (HTTP 404) at ${endpoint}.`;
  if (status === 502 || status === 504) {
    return `Backend deployment or upstream service failure (HTTP ${status}) at ${endpoint}.`;
  }
  if (status >= 500) return `Server encountered an unexpected error (HTTP ${status}) at ${endpoint}.`;
  return `Request failed (HTTP ${status}).`;
}

async function parseHttpError(response: Response, endpoint: string, fallback401: string): Promise<ApiError> {
  const ctype = (response.headers.get('content-type') || '').toLowerCase();
  if (!ctype.includes('application/json')) {
    return new ApiError(
      `Unexpected non-JSON response (HTTP ${response.status}) from ${endpoint}. Verify the unified /api route is active and returning JSON.`,
      response.status,
    );
  }
  const fallback = getHttpStatusFallback(response.status, endpoint, fallback401);
  const detail = await parseErrorDetail(response, fallback);
  return new ApiError(detail, response.status);
}

async function parseErrorDetail(response: Response, fallback: string): Promise<string> {
  try {
    const ctype = (response.headers.get('content-type') || '').toLowerCase();
    if (!ctype.includes('application/json')) {
      return fallback;
    }
    const body = (await response.json()) as { detail?: string | Array<{ msg?: string }> };
    if (typeof body.detail === 'string' && body.detail) {
      return body.detail;
    }
    if (Array.isArray(body.detail) && body.detail[0]?.msg) {
      return body.detail[0].msg;
    }
  } catch {
    // ignore non-json responses
  }
  return fallback;
}

async function authorizedJson<T>(
  path: string,
  accessToken: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const cleanToken = typeof accessToken === 'string' ? accessToken.trim() : '';
  if (!cleanToken || cleanToken === 'undefined' || cleanToken === 'null') {
    throw new ApiError('Your session has expired. Please log in again.', 401);
  }

  const baseUrl = ensureBackendUrlConfigured(`Request to ${path} failed`);
  const endpoint = `${baseUrl}${path}`;
  let response: Response;
  try {
    const result = await fetchWithAuthRetry(
      (token) =>
        fetch(endpoint, {
          method: options.method || 'GET',
          redirect: 'manual',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
            ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        }),
      cleanToken,
    );
    response = result.response;
  } catch (err) {
    if (err instanceof Error && err.message === 'SESSION_EXPIRED') {
      throw new ApiError('Your session has expired. Please log in again.', 401);
    }
    throw describeFetchFailure(path, 'Unable to connect to the TwinBridge API', err);
  }

  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    throw new ApiError(
      `API request to ${path} was redirected before reaching FastAPI. If using a Vercel preview URL, disable Vercel Deployment Protection or open the public production domain.`,
      response.status || 401,
    );
  }

  if (!response.ok) {
    const fallback = getHttpStatusFallback(
      response.status,
      path,
      'Your session has expired. Please log in again.',
    );
    const detail = await parseErrorDetail(response, fallback);
    throw new ApiError(detail, response.status);
  }

  return parseJsonOrThrowHtmlError<T>(response, path);
}

export async function fetchBackendHealth(): Promise<HealthCheckResult> {
  const baseUrl = ensureBackendUrlConfigured('Backend health check unavailable');
  const endpoint = `${baseUrl}/api/health`;
  const startedAt = performance.now();

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Network error';
    throw new ApiError(`Unable to reach backend at ${endpoint}: ${reason}`);
  }

  const latencyMs = Math.round(performance.now() - startedAt);

  if (!response.ok) {
    throw new ApiError(`Backend health check returned HTTP ${response.status}`, response.status);
  }

  const data = await parseJsonOrThrowHtmlError<HealthStatusResponse>(response, '/api/health');
  return { data, latencyMs };
}

export async function fetchSupabaseHealth(): Promise<SupabaseHealthResponse> {
  const baseUrl = ensureBackendUrlConfigured('Supabase health check unavailable');
  const endpoint = `${baseUrl}/api/health/supabase`;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Network error';
    throw new ApiError(`Unable to reach backend Supabase health check: ${reason}`);
  }

  if (!response.ok) {
    throw new ApiError(`Supabase health check returned HTTP ${response.status}`, response.status);
  }

  return parseJsonOrThrowHtmlError<SupabaseHealthResponse>(response, '/api/health/supabase');
}

export async function fetchBackendAuthStatus(): Promise<AuthStatusResponse> {
  const baseUrl = ensureBackendUrlConfigured('Auth status unavailable');
  const endpoint = `${baseUrl}/api/auth/status`;
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new ApiError(`Auth status returned HTTP ${response.status}`, response.status);
  }
  return parseJsonOrThrowHtmlError<AuthStatusResponse>(response, '/api/auth/status');
}

export async function fetchAuthCapabilities(): Promise<AuthCapabilitiesResponse> {
  const baseUrl = ensureBackendUrlConfigured('Auth capabilities unavailable');
  const endpoint = `${baseUrl}/api/auth/capabilities`;
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new ApiError(`Auth capabilities returned HTTP ${response.status}`, response.status);
  }
  return parseJsonOrThrowHtmlError<AuthCapabilitiesResponse>(response, '/api/auth/capabilities');
}

export async function checkUsernameAvailability(username: string): Promise<UsernameAvailabilityResponse> {
  const baseUrl = ensureBackendUrlConfigured('Username availability check unavailable');
  const endpoint = `${baseUrl}/api/auth/username-availability?username=${encodeURIComponent(username)}`;
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(response, `Username check failed (HTTP ${response.status})`);
    throw new ApiError(detail, response.status);
  }
  return parseJsonOrThrowHtmlError<UsernameAvailabilityResponse>(response, '/api/auth/username-availability');
}

export async function fetchMeWithToken(accessToken: string): Promise<BackendVerifiedUser> {
  return authorizedJson<BackendVerifiedUser>('/api/auth/me', accessToken);
}

export async function registerAccountWithBackend(
  payload: RegisterApiPayload,
): Promise<RegisterApiResponse> {
  const baseUrl = ensureBackendUrlConfigured('Registration unavailable');
  const endpoint = `${baseUrl}/api/auth/register`;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Network error';
    throw new ApiError(`Unable to reach registration service: ${reason}`);
  }

  if (!response.ok) {
    const detail = await parseErrorDetail(response, `Unable to complete registration (HTTP ${response.status}).`);
    throw new ApiError(detail, response.status);
  }

  return parseJsonOrThrowHtmlError<RegisterApiResponse>(response, '/api/auth/register');
}

export async function loginWithIdentifier(
  identifier: string,
  password: string,
): Promise<LoginApiResponse> {
  const baseUrl = ensureBackendUrlConfigured('Login service unavailable');
  const endpoint = `${baseUrl}/api/auth/login`;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ identifier, password }),
    });
  } catch (err) {
    throw describeFetchFailure(endpoint, 'Unable to reach backend login service', err);
  }

  if (!response.ok) {
    throw await parseHttpError(response, endpoint, 'Invalid username/email or password.');
  }

  return parseJsonOrThrowHtmlError<LoginApiResponse>(response, '/api/auth/login');
}

export async function verifyRoleEndpoint(
  accessToken: string,
  role: UserRole,
): Promise<BackendVerifiedUser> {
  const path = role === 'client' ? '/api/auth/client-only' : '/api/auth/freelancer-only';
  return authorizedJson<BackendVerifiedUser>(path, accessToken);
}

export async function fetchVerifiedCurrentUser(accessToken: string): Promise<BackendVerifiedUser> {
  return authorizedJson<BackendVerifiedUser>('/api/auth/me', accessToken);
}

export async function updateBackendProfile(
  accessToken: string,
  payload: ProfileUpdateInput,
): Promise<BackendVerifiedUser> {
  return authorizedJson<BackendVerifiedUser>('/api/auth/profile', accessToken, {
    method: 'PATCH',
    body: payload,
  });
}

// ============================================================================
// Client Portal APIs
// ============================================================================
export function fetchClientDashboard(accessToken: string): Promise<ClientDashboardResponse> {
  return authorizedJson<ClientDashboardResponse>('/api/client/dashboard', accessToken);
}

export function fetchClientCompanyProfile(accessToken: string): Promise<ClientCompanyProfile | null> {
  return authorizedJson<ClientCompanyProfile | null>('/api/client/company-profile', accessToken);
}

export function upsertClientCompanyProfile(
  accessToken: string,
  payload: ClientCompanyProfile,
): Promise<ClientCompanyProfile> {
  return authorizedJson<ClientCompanyProfile>('/api/client/company-profile', accessToken, {
    method: 'PUT',
    body: {
      company_name: payload.company_name,
      company_description: payload.company_description,
      website: payload.website || null,
      industry: payload.industry,
    },
  });
}

export function fetchProjects(
  accessToken: string,
  filters?: { status?: string; search?: string },
): Promise<Project[]> {
  const query = new URLSearchParams();
  if (filters?.status && filters.status !== 'all') query.set('status', filters.status);
  if (filters?.search?.trim()) query.set('search', filters.search.trim());
  const qs = query.toString();
  return authorizedJson<Project[]>(`/api/projects${qs ? `?${qs}` : ''}`, accessToken);
}

export async function createProject(accessToken: string, payload: ProjectCreateInput): Promise<Project> {
  const rows = await authorizedJson<Project[]>('/api/projects', accessToken, {
    method: 'POST',
    body: payload,
  });
  if (Array.isArray(rows) && rows[0]) {
    return rows[0];
  }
  throw new ApiError('Project creation did not return a project record.');
}

export function fetchProjectDetail(accessToken: string, projectId: string): Promise<ProjectDetailResponse> {
  return authorizedJson<ProjectDetailResponse>(`/api/projects/${encodeURIComponent(projectId)}`, accessToken);
}

export function updateProject(
  accessToken: string,
  projectId: string,
  payload: ProjectUpdateInput,
): Promise<Project> {
  return authorizedJson<Project>(`/api/projects/${encodeURIComponent(projectId)}`, accessToken, {
    method: 'PATCH',
    body: payload,
  });
}

export function deleteProject(
  accessToken: string,
  projectId: string,
): Promise<{ deleted: boolean; id: string }> {
  return authorizedJson<{ deleted: boolean; id: string }>(
    `/api/projects/${encodeURIComponent(projectId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export function createProjectRequirement(
  accessToken: string,
  projectId: string,
  payload: { requirement_title: string; requirement_description: string; priority: RequirementPriority },
): Promise<ProjectRequirement[]> {
  return authorizedJson<ProjectRequirement[]>(
    `/api/projects/${encodeURIComponent(projectId)}/requirements`,
    accessToken,
    { method: 'POST', body: payload },
  );
}

export function inviteFreelancerByUsername(
  accessToken: string,
  projectId: string,
  freelancerUsername: string,
  memberRole: 'freelancer' | 'reviewer' = 'freelancer',
): Promise<ProjectMember> {
  return authorizedJson<ProjectMember>(
    `/api/projects/${encodeURIComponent(projectId)}/invitations`,
    accessToken,
    {
      method: 'POST',
      body: {
        freelancer_username: freelancerUsername.trim().replace(/^@/, '').toLowerCase(),
        member_role: memberRole,
      },
    },
  );
}

// ============================================================================
// Freelancer Portal APIs
// ============================================================================
export function fetchFreelancerDashboard(accessToken: string): Promise<FreelancerDashboardResponse> {
  return authorizedJson<FreelancerDashboardResponse>('/api/freelancer/dashboard', accessToken);
}

export function exploreFreelancerProjects(
  accessToken: string,
  filters?: { search?: string; category?: string; myWorkOnly?: boolean },
): Promise<ExploreProjectItem[]> {
  const query = new URLSearchParams();
  if (filters?.search?.trim()) query.set('search', filters.search.trim());
  if (filters?.category && filters.category !== 'all') query.set('category', filters.category);
  if (filters?.myWorkOnly) query.set('my_work_only', 'true');
  const qs = query.toString();
  return authorizedJson<ExploreProjectItem[]>(
    `/api/freelancer/projects/explore${qs ? `?${qs}` : ''}`,
    accessToken,
  );
}

export function respondToInvitation(
  accessToken: string,
  projectId: string,
  invitationStatus: Extract<InvitationStatus, 'accepted' | 'declined'>,
): Promise<ProjectMember> {
  return authorizedJson<ProjectMember>(
    `/api/projects/${encodeURIComponent(projectId)}/invitations/respond`,
    accessToken,
    {
      method: 'PATCH',
      body: { invitation_status: invitationStatus },
    },
  );
}

export function fetchFreelancerSkills(accessToken: string): Promise<FreelancerSkill[]> {
  return authorizedJson<FreelancerSkill[]>('/api/freelancer/skills', accessToken);
}

export function addFreelancerSkill(
  accessToken: string,
  skillName: string,
  skillLevel: SkillLevel,
): Promise<FreelancerSkill> {
  return authorizedJson<FreelancerSkill>('/api/freelancer/skills', accessToken, {
    method: 'POST',
    body: { skill_name: skillName, skill_level: skillLevel },
  });
}

export function updateFreelancerSkill(
  accessToken: string,
  skillId: string,
  skillLevel: SkillLevel,
): Promise<FreelancerSkill> {
  return authorizedJson<FreelancerSkill>(
    `/api/freelancer/skills/${encodeURIComponent(skillId)}`,
    accessToken,
    {
      method: 'PATCH',
      body: { skill_level: skillLevel },
    },
  );
}

export function deleteFreelancerSkill(
  accessToken: string,
  skillId: string,
): Promise<{ deleted: boolean; id: string }> {
  return authorizedJson<{ deleted: boolean; id: string }>(
    `/api/freelancer/skills/${encodeURIComponent(skillId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export function fetchFreelancerPortfolio(accessToken: string): Promise<PortfolioItem[]> {
  return authorizedJson<PortfolioItem[]>('/api/freelancer/portfolio', accessToken);
}

export function createFreelancerPortfolioItem(
  accessToken: string,
  payload: {
    title: string;
    description: string;
    category: string;
    project_url?: string | null;
    skills_used: string[];
    media_path?: string | null;
    media_mime_type?: string | null;
  },
): Promise<PortfolioItem> {
  return authorizedJson<PortfolioItem>('/api/freelancer/portfolio', accessToken, {
    method: 'POST',
    body: payload,
  });
}

export function updateFreelancerPortfolioItem(
  accessToken: string,
  itemId: string,
  payload: {
    title?: string;
    description?: string;
    category?: string;
    project_url?: string | null;
    skills_used?: string[];
    media_path?: string | null;
    media_mime_type?: string | null;
  },
): Promise<PortfolioItem> {
  return authorizedJson<PortfolioItem>(
    `/api/freelancer/portfolio/${encodeURIComponent(itemId)}`,
    accessToken,
    {
      method: 'PATCH',
      body: payload,
    },
  );
}

export function deleteFreelancerPortfolioItem(
  accessToken: string,
  itemId: string,
): Promise<{ deleted: boolean; id: string }> {
  return authorizedJson<{ deleted: boolean; id: string }>(
    `/api/freelancer/portfolio/${encodeURIComponent(itemId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

// ============================================================================
// Private Storage APIs (RLS Enforced)
// ============================================================================
export async function uploadPrivateFile(
  accessToken: string,
  bucket: Phase3Bucket,
  file: File,
  projectId?: string,
): Promise<UploadedStorageObject> {
  const query = new URLSearchParams({ bucket, filename: file.name });
  if (projectId) query.set('project_id', projectId);

  const response = await fetch(`${getBaseUrl()}/api/storage/upload?${query.toString()}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': file.type || 'application/octet-stream',
    },
    body: file,
  });

  if (!response.ok) {
    const detail = await parseErrorDetail(response, `File upload failed (HTTP ${response.status})`);
    throw new ApiError(detail, response.status);
  }

  return (await response.json()) as UploadedStorageObject;
}

export function fetchSignedStorageUrl(
  accessToken: string,
  bucket: Phase3Bucket,
  path: string,
  expiresIn = 3600,
): Promise<{ bucket: string; path: string; signed_url: string; expires_in: number }> {
  return authorizedJson<{ bucket: string; path: string; signed_url: string; expires_in: number }>(
    '/api/storage/signed-url',
    accessToken,
    {
      method: 'POST',
      body: { bucket, path, expires_in: expiresIn },
    },
  );
}

export function fetchProjectAttachments(
  accessToken: string,
  projectId: string,
): Promise<ProjectAttachmentItem[]> {
  return authorizedJson<ProjectAttachmentItem[]>(
    `/api/projects/${encodeURIComponent(projectId)}/attachments`,
    accessToken,
  );
}

export function deleteStorageObject(
  accessToken: string,
  bucket: Phase3Bucket,
  path: string,
): Promise<{ deleted: boolean; bucket: string; path: string }> {
  return authorizedJson<{ deleted: boolean; bucket: string; path: string }>(
    '/api/storage/object',
    accessToken,
    {
      method: 'DELETE',
      body: { bucket, path },
    },
  );
}

// ============================================================================
// Phase 4 Unified Chat & Attachment APIs (RLS Enforced)
// ============================================================================
export function fetchConversations(accessToken: string): Promise<ConversationSummary[]> {
  return authorizedJson<ConversationSummary[]>('/api/conversations', accessToken);
}

export function fetchUnreadCounts(accessToken: string): Promise<UnreadCountsResponse> {
  return authorizedJson<UnreadCountsResponse>('/api/conversations/unread-counts', accessToken);
}

export function createOrGetProjectConversation(
  accessToken: string,
  projectId: string,
  title?: string,
): Promise<{ conversation: ConversationSummary; created: boolean }> {
  return authorizedJson<{ conversation: ConversationSummary; created: boolean }>(
    '/api/conversations',
    accessToken,
    {
      method: 'POST',
      body: { project_id: projectId, ...(title ? { title } : {}) },
    },
  );
}

export function fetchConversationDetail(
  accessToken: string,
  conversationId: string,
): Promise<ConversationDetailResponse> {
  return authorizedJson<ConversationDetailResponse>(
    `/api/conversations/${encodeURIComponent(conversationId)}`,
    accessToken,
  );
}

export function fetchConversationMessages(
  accessToken: string,
  conversationId: string,
  options?: { limit?: number; before?: string },
): Promise<MessagesPageResponse> {
  const query = new URLSearchParams();
  if (options?.limit) query.set('limit', String(options.limit));
  if (options?.before) query.set('before', options.before);
  const qs = query.toString();
  return authorizedJson<MessagesPageResponse>(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages${qs ? `?${qs}` : ''}`,
    accessToken,
  );
}

export function sendConversationMessage(
  accessToken: string,
  conversationId: string,
  payload: {
    content: string;
    message_type?: 'text' | 'file';
    reply_to_message_id?: string | null;
    attachments?: Array<{
      file_name: string;
      file_url: string;
      file_type: string;
      file_size: number;
    }>;
  },
): Promise<ChatMessage> {
  return authorizedJson<ChatMessage>(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    accessToken,
    {
      method: 'POST',
      body: payload,
    },
  );
}

export function markConversationRead(
  accessToken: string,
  conversationId: string,
  ackType: 'delivered' | 'read' = 'read',
  lastReadMessageId?: string,
): Promise<{ updated: boolean }> {
  return authorizedJson<{ updated: boolean }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/read`,
    accessToken,
    {
      method: 'PATCH',
      body: {
        ack_type: ackType,
        ...(lastReadMessageId ? { last_read_message_id: lastReadMessageId } : {}),
      },
    },
  );
}

export async function uploadConversationAttachment(
  accessToken: string,
  conversationId: string,
  file: File,
): Promise<UploadedChatAttachmentDraft> {
  const query = new URLSearchParams({ filename: file.name });
  const response = await fetch(
    `${getBaseUrl()}/api/conversations/${encodeURIComponent(conversationId)}/attachments/upload?${query.toString()}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': file.type || 'application/octet-stream',
      },
      body: file,
    },
  );

  if (!response.ok) {
    const detail = await parseErrorDetail(response, `Attachment upload failed (HTTP ${response.status})`);
    throw new ApiError(detail, response.status);
  }

  return (await response.json()) as UploadedChatAttachmentDraft;
}

export function fetchConversationAttachmentUrl(
  accessToken: string,
  conversationId: string,
  attachmentId: string,
): Promise<{ attachment_id: string; file_name: string; file_type: string; signed_url: string; expires_in: number }> {
  return authorizedJson<{
    attachment_id: string;
    file_name: string;
    file_type: string;
    signed_url: string;
    expires_in: number;
  }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/attachments/${encodeURIComponent(attachmentId)}/url`,
    accessToken,
  );
}


// ---------------------------------------------------------------------------
// Phase 5: WhatsApp, Email, Voice & Unified Communication Hub API
// ---------------------------------------------------------------------------

export async function fetchWhatsAppStatus(accessToken: string): Promise<WhatsAppStatusResponse> {
  return authorizedJson<WhatsAppStatusResponse>('/api/integrations/whatsapp/status', accessToken);
}

export async function connectWhatsAppNumber(
  accessToken: string,
  payload: { phone_number: string; display_name: string; consent_granted: boolean },
): Promise<{ connected: boolean; provider_configured: boolean; configuration_note: string }> {
  return authorizedJson('/api/integrations/whatsapp/connect', accessToken, {
    method: 'POST',
    body: payload,
  });
}

export async function sendWhatsAppMessage(
  accessToken: string,
  payload: { project_id: string; to_number: string; body_text: string },
): Promise<{ configured: boolean; sent: boolean; delivery_status: string; detail: string }> {
  return authorizedJson('/api/communications/whatsapp/send', accessToken, {
    method: 'POST',
    body: payload,
  });
}

export async function sendProjectEmail(
  accessToken: string,
  payload: {
    project_id: string;
    recipient_email: string;
    subject: string;
    body_text: string;
    notification_type: 'invitation' | 'project_update' | 'message_alert' | 'general';
  },
): Promise<{ configured: boolean; sent: boolean; delivery_status: string; detail: string }> {
  return authorizedJson('/api/communications/email/send', accessToken, {
    method: 'POST',
    body: payload,
  });
}

export async function uploadVoiceMessage(
  accessToken: string,
  projectId: string,
  audioBlob: Blob,
  filename: string,
  durationSeconds?: number,
): Promise<{ voice_message: VoiceMessageItem; storage_path: string }> {
  const params = new URLSearchParams({ project_id: projectId, filename });
  if (durationSeconds !== undefined) {
    params.set('duration_seconds', String(Math.round(durationSeconds)));
  }
  const response = await fetch(`${getBaseUrl()}/api/voice/upload?${params.toString()}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': (audioBlob.type || 'audio/webm').split(';')[0],
    },
    body: audioBlob,
  });
  if (!response.ok) {
    const detail = await parseErrorDetail(response, `Voice upload failed (HTTP ${response.status})`);
    throw new ApiError(detail, response.status);
  }
  return (await response.json()) as { voice_message: VoiceMessageItem; storage_path: string };
}

export async function fetchVoiceSignedUrl(
  accessToken: string,
  voiceId: string,
): Promise<{ voice_message: VoiceMessageItem; signed_url: string; expires_in: number }> {
  return authorizedJson(`/api/voice/${encodeURIComponent(voiceId)}`, accessToken);
}

export async function requestVoiceTranscription(
  accessToken: string,
  voiceId: string,
): Promise<{ voice_id: string; configured: boolean; transcription_status: string; detail: string }> {
  return authorizedJson(`/api/voice/${encodeURIComponent(voiceId)}/transcribe`, accessToken, { method: 'POST' });
}

export async function fetchVoiceTranscription(
  accessToken: string,
  voiceId: string,
): Promise<{
  voice_id: string;
  transcription: string | null;
  transcription_status: string;
  extracted_facts: VoiceExtractedFact[];
  transcription_configured: boolean;
}> {
  return authorizedJson(`/api/voice/${encodeURIComponent(voiceId)}/transcription`, accessToken);
}

export async function fetchUnifiedCommunications(
  accessToken: string,
  params?: { project_id?: string; channel?: string },
): Promise<UnifiedCommunicationsResponse> {
  const qs = new URLSearchParams();
  if (params?.project_id) qs.set('project_id', params.project_id);
  if (params?.channel && params.channel !== 'all') qs.set('channel', params.channel);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return authorizedJson<UnifiedCommunicationsResponse>(`/api/communications${suffix}`, accessToken);
}

export async function fetchNotificationPreferences(accessToken: string): Promise<NotificationPreferences> {
  return authorizedJson<NotificationPreferences>('/api/communications/preferences', accessToken);
}

export async function updateNotificationPreferences(
  accessToken: string,
  payload: NotificationPreferences,
): Promise<NotificationPreferences> {
  return authorizedJson<NotificationPreferences>('/api/communications/preferences', accessToken, {
    method: 'PUT',
    body: payload,
  });
}


// ---------------------------------------------------------------------------
// Phase 6: Client AI Twin API
// ---------------------------------------------------------------------------

import type {
  AiModelHealthResponse,
  AiTwinStructuredMetadata,
  ClientAiConversation,
  ClientAiMessage,
  ClientAiOverviewResponse,
  ClientAiProjectDashboardResponse,
} from '../types/aiTwin';

export async function fetchAiModelHealth(): Promise<AiModelHealthResponse> {
  const endpoint = `${getBaseUrl()}/api/ai/health`;
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new ApiError(`AI model health check returned HTTP ${response.status}`, response.status);
  }
  return (await response.json()) as AiModelHealthResponse;
}

export async function fetchClientAiTwinOverview(accessToken: string): Promise<ClientAiOverviewResponse> {
  return authorizedJson<ClientAiOverviewResponse>('/api/client/ai-twin', accessToken);
}

export async function fetchClientAiTwinProject(
  accessToken: string,
  projectId: string,
): Promise<ClientAiProjectDashboardResponse> {
  return authorizedJson<ClientAiProjectDashboardResponse>(
    `/api/client/ai-twin/projects/${encodeURIComponent(projectId)}`,
    accessToken,
  );
}

export async function fetchClientAiConversation(
  accessToken: string,
  conversationId: string,
): Promise<{ conversation: ClientAiConversation; messages: ClientAiMessage[] }> {
  return authorizedJson(`/api/client/ai-twin/conversations/${encodeURIComponent(conversationId)}`, accessToken);
}

export async function fetchClientAiConversations(
  accessToken: string,
  projectId?: string,
): Promise<{ conversations: ClientAiConversation[] }> {
  const qs = projectId ? `?project_id=${encodeURIComponent(projectId)}` : '';
  return authorizedJson(`/api/client/ai-twin/conversations${qs}`, accessToken);
}

export async function deleteClientAiConversation(
  accessToken: string,
  conversationId: string,
): Promise<{ deleted: boolean; conversation_id: string }> {
  return authorizedJson(`/api/client/ai-twin/conversations/${encodeURIComponent(conversationId)}`, accessToken, {
    method: 'DELETE',
  });
}

export async function sendClientAiChat(
  accessToken: string,
  payload: { project_id?: string | null; conversation_id?: string | null; message: string },
): Promise<{
  ai_available: boolean;
  conversation: ClientAiConversation;
  user_message: ClientAiMessage | null;
  ai_message: ClientAiMessage | null;
  structured_response?: AiTwinStructuredMetadata | null;
  memory_updates?: {
    extracted?: Array<{ id?: string; content?: string }>;
    confirmed?: string[];
    rejected?: string[];
    deleted?: string[];
    updated?: string[];
  };
  discovery?: import('../types/aiTwin').DiscoveryProgressInfo;
  error?: string | null;
}> {
  return authorizedJson('/api/client/ai-twin/chat', accessToken, {
    method: 'POST',
    body: payload,
  });
}

export async function fetchGeneralPersonalConversation(
  accessToken: string,
): Promise<{ conversation: ClientAiConversation; messages: ClientAiMessage[] }> {
  return authorizedJson('/api/client/ai-twin/general/conversation', accessToken);
}

export async function startNewGeneralPersonalConversation(
  accessToken: string,
): Promise<{ conversation: ClientAiConversation; messages: ClientAiMessage[] }> {
  return authorizedJson('/api/client/ai-twin/general/new', accessToken, {
    method: 'POST',
  });
}

async function consumeAuthorizedNdjsonStream<
  TMessage = ClientAiMessage,
  TConversation = ClientAiConversation,
>(
  path: string,
  accessToken: string,
  body: unknown,
  onChunk: (chunk: import('../types/aiTwin').NdjsonStreamChunk<TMessage, TConversation>) => void,
  signal?: AbortSignal,
): Promise<import('../types/aiTwin').NdjsonStreamChunk<TMessage, TConversation> | null> {
  const resp = await fetch(`${getBaseUrl()}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/x-ndjson',
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!resp.ok || !resp.body) {
    throw new ApiError(`Streaming request failed (${resp.status})`, resp.status);
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let terminal: import('../types/aiTwin').NdjsonStreamChunk<TMessage, TConversation> | null = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      let parsed: import('../types/aiTwin').NdjsonStreamChunk<TMessage, TConversation>;
      try {
        parsed = JSON.parse(line) as import('../types/aiTwin').NdjsonStreamChunk<TMessage, TConversation>;
      } catch {
        continue;
      }
      onChunk(parsed);
      if (parsed.done) terminal = parsed;
    }
  }
  const trailing = buffer.trim();
  if (trailing) {
    try {
      const parsed = JSON.parse(trailing) as import('../types/aiTwin').NdjsonStreamChunk<TMessage, TConversation>;
      onChunk(parsed);
      if (parsed.done) terminal = parsed;
    } catch {
      // Ignore incomplete trailing fragment if valid chunks were already delivered
    }
  }
  return terminal;
}

export async function streamClientAiChat(
  accessToken: string,
  payload: { project_id?: string | null; conversation_id?: string | null; message: string },
  onChunk: (chunk: import('../types/aiTwin').NdjsonStreamChunk<ClientAiMessage, ClientAiConversation>) => void,
  signal?: AbortSignal,
) {
  return consumeAuthorizedNdjsonStream<ClientAiMessage, ClientAiConversation>(
    '/api/client/ai-twin/chat/stream',
    accessToken,
    payload,
    onChunk,
    signal,
  );
}

export async function generateClientProjectPlan(
  accessToken: string,
  projectId: string,
  task: string,
): Promise<import('../types/aiTwin').OrvynPlanResponse> {
  return authorizedJson(`/api/client/ai-twin/projects/${encodeURIComponent(projectId)}/plan`, accessToken, {
    method: 'POST',
    body: { task },
  });
}

export async function delegateClientProjectTask(
  accessToken: string,
  projectId: string,
  agentId: 'planner' | 'coder' | 'researcher' | 'exam_prep' | 'all',
  task: string,
): Promise<import('../types/aiTwin').OrvynDelegateResponse> {
  return authorizedJson(`/api/client/ai-twin/projects/${encodeURIComponent(projectId)}/delegate`, accessToken, {
    method: 'POST',
    body: { agent_id: agentId, task },
  });
}

export async function fetchClientDiscoveryStatus(accessToken: string) {
  return authorizedJson<{
    discovery: import('../types/aiTwin').DiscoveryProgressInfo;
    confirmed: import('../types/clientWorkspace').ClientMemoryFact[];
    unconfirmed: import('../types/clientWorkspace').ClientMemoryFact[];
    learned_by_category: Record<string, import('../types/clientWorkspace').ClientMemoryFact[]>;
    recent_learning_events: Array<Record<string, unknown>>;
  }>('/api/client/ai-twin/discovery', accessToken);
}

export async function controlClientDiscovery(
  accessToken: string,
  action: 'start' | 'pause' | 'resume' | 'stop',
) {
  return authorizedJson<{
    action: string;
    discovery: import('../types/aiTwin').DiscoveryProgressInfo;
  }>('/api/client/ai-twin/discovery', accessToken, {
    method: 'POST',
    body: { action },
  });
}

export async function fetchFreelancerDiscoveryStatus(accessToken: string) {
  return authorizedJson<{
    discovery: import('../types/aiTwin').DiscoveryProgressInfo;
    memories: FreelancerAiMemoryRecord[];
    learned_by_category: Record<string, FreelancerAiMemoryRecord[]>;
  }>('/api/freelancer/ai/discovery', accessToken);
}

export async function controlFreelancerDiscovery(
  accessToken: string,
  action: 'start' | 'pause' | 'resume' | 'stop',
) {
  return authorizedJson<{
    action: string;
    discovery: { status: import('../types/aiTwin').DiscoveryModeStatus };
  }>('/api/freelancer/ai/discovery', accessToken, {
    method: 'POST',
    body: { action },
  });
}

export async function deleteFreelancerMemory(accessToken: string, memoryId: string) {
  return authorizedJson<{ deleted: boolean; memory_id: string }>(
    `/api/freelancer/ai/memory/${encodeURIComponent(memoryId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function decideDesignSuggestion(
  accessToken: string,
  suggestionId: string,
  status: 'approved' | 'rejected' | 'superseded',
): Promise<unknown> {
  return authorizedJson(`/api/client/ai-twin/suggestions/${encodeURIComponent(suggestionId)}`, accessToken, {
    method: 'PATCH',
    body: { status },
  });
}

export async function respondToApprovalRequest(
  accessToken: string,
  approvalId: string,
  decision: 'approved' | 'rejected' | 'changes_requested',
  decision_note = '',
): Promise<unknown> {
  return authorizedJson(`/api/client/ai-twin/approvals/${encodeURIComponent(approvalId)}/respond`, accessToken, {
    method: 'POST',
    body: { decision, decision_note },
  });
}

// ---------------------------------------------------------------------------
// Phase 7: Freelancer AI Assistant API
// ---------------------------------------------------------------------------

import type {
  FreelancerAiConversation,
  FreelancerAiMemoryRecord,
  FreelancerAiMessage,
  FreelancerAiOverviewResponse,
  FreelancerAiStructuredMetadata,
  FreelancerChatSummaryDraft,
  FreelancerClientQuestionsDraft,
  FreelancerProjectAnalysisData,
  FreelancerProjectSummaryCard,
  FreelancerTechnicalPlanRecord,
  FreelancerUpdateDraft,
} from '../types/freelancerAi';

export async function fetchFreelancerAiOverview(accessToken: string): Promise<FreelancerAiOverviewResponse> {
  return authorizedJson<FreelancerAiOverviewResponse>('/api/freelancer/ai/overview', accessToken);
}

export async function fetchFreelancerAiConversations(
  accessToken: string,
  projectId?: string,
): Promise<{ conversations: FreelancerAiConversation[] }> {
  const qs = projectId ? `?project_id=${encodeURIComponent(projectId)}` : '';
  return authorizedJson(`/api/freelancer/ai/conversations${qs}`, accessToken);
}

export async function fetchFreelancerAiConversation(
  accessToken: string,
  conversationId: string,
): Promise<{ conversation: FreelancerAiConversation; messages: FreelancerAiMessage[] }> {
  return authorizedJson(`/api/freelancer/ai/conversations/${encodeURIComponent(conversationId)}`, accessToken);
}

export async function deleteFreelancerAiConversation(
  accessToken: string,
  conversationId: string,
): Promise<{ deleted: boolean; conversation_id: string }> {
  return authorizedJson(`/api/freelancer/ai/conversations/${encodeURIComponent(conversationId)}`, accessToken, {
    method: 'DELETE',
  });
}

export async function sendFreelancerAiChat(
  accessToken: string,
  payload: { project_id?: string | null; conversation_id?: string | null; message: string },
): Promise<{
  ai_available: boolean;
  conversation: FreelancerAiConversation;
  user_message: FreelancerAiMessage | null;
  ai_message: FreelancerAiMessage | null;
  structured_response?: FreelancerAiStructuredMetadata | null;
  learned_memories_count?: number;
  learned_memories?: string[];
  error?: string | null;
}> {
  return authorizedJson('/api/freelancer/ai/chat', accessToken, {
    method: 'POST',
    body: payload,
  });
}

export async function streamFreelancerAiChat(
  accessToken: string,
  payload: { project_id?: string | null; conversation_id?: string | null; message: string },
  onChunk: (chunk: import('../types/aiTwin').NdjsonStreamChunk<FreelancerAiMessage, FreelancerAiConversation>) => void,
  signal?: AbortSignal,
) {
  return consumeAuthorizedNdjsonStream<FreelancerAiMessage, FreelancerAiConversation>(
    '/api/freelancer/ai/chat/stream',
    accessToken,
    payload,
    onChunk,
    signal,
  );
}

export async function generateFreelancerOrvynPlan(
  accessToken: string,
  projectId: string,
  task: string,
): Promise<import('../types/aiTwin').OrvynPlanResponse> {
  return authorizedJson(`/api/freelancer/ai/projects/${encodeURIComponent(projectId)}/orvyn-plan`, accessToken, {
    method: 'POST',
    body: { task },
  });
}

export async function delegateFreelancerTask(
  accessToken: string,
  payload: {
    project_id?: string | null;
    agent_id: 'planner' | 'coder' | 'researcher' | 'exam_prep' | 'all';
    task: string;
  },
): Promise<import('../types/aiTwin').OrvynDelegateResponse> {
  return authorizedJson('/api/freelancer/ai/delegate', accessToken, {
    method: 'POST',
    body: payload,
  });
}

export async function fetchFreelancerProjectAnalysis(
  accessToken: string,
  projectId: string,
): Promise<{
  project: FreelancerProjectSummaryCard;
  analysis: { id?: string; analysis: FreelancerProjectAnalysisData; updated_at?: string } | null;
}> {
  return authorizedJson(`/api/freelancer/ai/projects/${encodeURIComponent(projectId)}/analysis`, accessToken);
}

export async function runFreelancerProjectAnalysis(
  accessToken: string,
  projectId: string,
  focus = '',
): Promise<{
  ai_available: boolean;
  analysis: { id?: string; analysis: FreelancerProjectAnalysisData; updated_at?: string } | null;
  error?: string | null;
}> {
  return authorizedJson(`/api/freelancer/ai/projects/${encodeURIComponent(projectId)}/analyze`, accessToken, {
    method: 'POST',
    body: { focus },
  });
}

export async function fetchFreelancerTechnicalPlans(
  accessToken: string,
  projectId: string,
): Promise<{ plans: FreelancerTechnicalPlanRecord[] }> {
  return authorizedJson(`/api/freelancer/ai/projects/${encodeURIComponent(projectId)}/technical-plan`, accessToken);
}

export async function generateFreelancerTechnicalPlan(
  accessToken: string,
  projectId: string,
  instructions = '',
): Promise<{
  ai_available: boolean;
  plan: FreelancerTechnicalPlanRecord | null;
  estimate_disclaimer?: string;
  error?: string | null;
}> {
  return authorizedJson(`/api/freelancer/ai/projects/${encodeURIComponent(projectId)}/technical-plan`, accessToken, {
    method: 'POST',
    body: { instructions },
  });
}

export async function saveFreelancerTechnicalPlan(
  accessToken: string,
  projectId: string,
  planId: string,
  payload: {
    title: string;
    project_understanding: string;
    phases: FreelancerTechnicalPlanRecord['phases'];
    is_freelancer_approved: boolean;
    status: 'draft' | 'approved' | 'outdated';
  },
): Promise<{ plan: FreelancerTechnicalPlanRecord }> {
  return authorizedJson(
    `/api/freelancer/ai/projects/${encodeURIComponent(projectId)}/technical-plan/${encodeURIComponent(planId)}`,
    accessToken,
    {
      method: 'PUT',
      body: payload,
    },
  );
}

export async function prepareFreelancerClientQuestions(
  accessToken: string,
  projectId: string,
  focus_area = '',
): Promise<{ ai_available: boolean; questions: FreelancerClientQuestionsDraft | null; error?: string | null }> {
  return authorizedJson(`/api/freelancer/ai/projects/${encodeURIComponent(projectId)}/questions`, accessToken, {
    method: 'POST',
    body: { focus_area },
  });
}

export async function summarizeFreelancerProjectChat(
  accessToken: string,
  projectId: string,
): Promise<{ ai_available: boolean; summary: FreelancerChatSummaryDraft | null; error?: string | null }> {
  return authorizedJson(`/api/freelancer/ai/projects/${encodeURIComponent(projectId)}/summarize-chat`, accessToken, {
    method: 'POST',
    body: {},
  });
}

export async function draftFreelancerProjectUpdate(
  accessToken: string,
  projectId: string,
  progress_notes = '',
  tone: 'professional' | 'concise' | 'detailed' = 'professional',
): Promise<{ ai_available: boolean; draft: FreelancerUpdateDraft | null; error?: string | null }> {
  return authorizedJson(`/api/freelancer/ai/projects/${encodeURIComponent(projectId)}/draft-update`, accessToken, {
    method: 'POST',
    body: { progress_notes, tone },
  });
}

export async function fetchFreelancerProjectMemory(
  accessToken: string,
  projectId: string,
): Promise<{ memories: FreelancerAiMemoryRecord[] }> {
  return authorizedJson(`/api/freelancer/ai/projects/${encodeURIComponent(projectId)}/memory`, accessToken);
}

export async function saveFreelancerProjectMemory(
  accessToken: string,
  projectId: string,
  payload: {
    memory_category: FreelancerAiMemoryRecord['memory_category'];
    title: string;
    content: string;
    is_freelancer_approved?: boolean;
  },
): Promise<{ memory: FreelancerAiMemoryRecord }> {
  return authorizedJson(`/api/freelancer/ai/projects/${encodeURIComponent(projectId)}/memory`, accessToken, {
    method: 'POST',
    body: payload,
  });
}

// ---------------------------------------------------------------------------
// Phase 8: Dual-Agent Communication Engine API
// ---------------------------------------------------------------------------

import type {
  DualAgentConflictRecord,
  DualAgentMessageRecord,
  DualAgentOverviewResponse,
  DualAgentProposalRecord,
  DualAgentSummaryData,
} from '../types/dualAgent';

export async function fetchDualAgentOverview(
  accessToken: string,
  projectId: string,
): Promise<DualAgentOverviewResponse> {
  return authorizedJson<DualAgentOverviewResponse>(
    `/api/dual-agent/projects/${encodeURIComponent(projectId)}/overview`,
    accessToken,
  );
}

export async function runDualAgentExchange(
  accessToken: string,
  projectId: string,
  topic: string,
  max_exchanges = 4,
): Promise<{
  ai_available: boolean;
  status: string;
  stop_reason: string;
  exchanges_executed: number;
  model_calls: number;
  messages: DualAgentMessageRecord[];
  proposals: DualAgentProposalRecord[];
}> {
  return authorizedJson(`/api/dual-agent/projects/${encodeURIComponent(projectId)}/run`, accessToken, {
    method: 'POST',
    body: { topic, max_exchanges },
  });
}

export async function postDualAgentMessage(
  accessToken: string,
  projectId: string,
  message_content: string,
  message_type = 'technical_question',
): Promise<{ duplicate: boolean; message: DualAgentMessageRecord | null }> {
  return authorizedJson(`/api/dual-agent/projects/${encodeURIComponent(projectId)}/messages`, accessToken, {
    method: 'POST',
    body: { message_type, message_content },
  });
}

export async function detectDualAgentConflicts(
  accessToken: string,
  projectId: string,
  focus = '',
): Promise<{ ai_available: boolean; summary?: string; conflicts: DualAgentConflictRecord[]; error?: string }> {
  return authorizedJson(`/api/dual-agent/projects/${encodeURIComponent(projectId)}/conflicts/detect`, accessToken, {
    method: 'POST',
    body: { focus },
  });
}

export async function resolveDualAgentConflict(
  accessToken: string,
  conflictId: string,
  resolution_status: 'resolved' | 'rejected' | 'escalated' | 'awaiting_client' | 'awaiting_freelancer',
  human_decision: string,
): Promise<{ conflict: DualAgentConflictRecord | null }> {
  return authorizedJson(`/api/dual-agent/conflicts/${encodeURIComponent(conflictId)}/resolve`, accessToken, {
    method: 'POST',
    body: { resolution_status, human_decision },
  });
}

export async function reviewDualAgentProposal(
  accessToken: string,
  proposalId: string,
  decision: 'approved' | 'rejected' | 'needs_clarification',
  review_note = '',
): Promise<{ proposal: DualAgentProposalRecord | null }> {
  return authorizedJson(`/api/dual-agent/proposals/${encodeURIComponent(proposalId)}/review`, accessToken, {
    method: 'POST',
    body: { decision, review_note },
  });
}

export async function fetchDualAgentSummary(
  accessToken: string,
  projectId: string,
): Promise<{ ai_available: boolean; summary: DualAgentSummaryData | null; error?: string }> {
  return authorizedJson(`/api/dual-agent/projects/${encodeURIComponent(projectId)}/summary`, accessToken);
}

// ---------------------------------------------------------------------------
// Freelancer Discovery API (Whitelisted Public Fields Only)
// ---------------------------------------------------------------------------

import type {
  DiscoverClientProfile,
  PublicFreelancerDetailResponse,
  PublicFreelancerProfile,
} from '../types/portal';

export async function discoverClients(
  accessToken: string,
  params?: { search?: string; category?: string; location?: string; limit?: number; offset?: number },
): Promise<{ clients: DiscoverClientProfile[]; total: number }> {
  const qs = new URLSearchParams();
  if (params?.search) qs.set('search', params.search);
  if (params?.category && params.category !== 'all') qs.set('category', params.category);
  if (params?.location) qs.set('location', params.location);
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.offset) qs.set('offset', String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return authorizedJson<{ clients: DiscoverClientProfile[]; total: number }>(
    `/api/clients/discover${suffix}`,
    accessToken,
  );
}

export async function discoverFreelancers(
  accessToken: string,
  params?: { search?: string; skill?: string; category?: string; location?: string; sort?: 'completion' | 'name'; limit?: number },
): Promise<{ freelancers: PublicFreelancerProfile[] }> {
  const qs = new URLSearchParams();
  if (params?.search) qs.set('search', params.search);
  if (params?.skill) qs.set('skill', params.skill);
  if (params?.category && params.category !== 'all') qs.set('category', params.category);
  if (params?.location) qs.set('location', params.location);
  if (params?.sort) qs.set('sort', params.sort);
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return authorizedJson<{ freelancers: PublicFreelancerProfile[] }>(`/api/freelancers/discover${suffix}`, accessToken);
}

export async function fetchPublicFreelancerProfile(
  accessToken: string,
  username: string,
): Promise<PublicFreelancerDetailResponse> {
  return authorizedJson<PublicFreelancerDetailResponse>(
    `/api/freelancers/profile/${encodeURIComponent(username.replace(/^@/, ''))}`,
    accessToken,
  );
}

// ---------------------------------------------------------------------------
// Phase 9: Autonomy, Approval & Synchronization API
// ---------------------------------------------------------------------------

import type {
  AiActionAuditLogRecord,
  AutonomyLevel,
  ProjectAutonomySettingsRecord,
  ProjectDecisionVersionRecord,
  ProjectProposalRecord,
  ProjectSyncStateRecord,
  ProposalCategory,
} from '../types/phase9';

export async function fetchGovernanceApprovals(
  accessToken: string,
  projectId: string,
  params?: { status?: string; category?: string },
): Promise<{ viewer_role: 'client' | 'freelancer'; proposals: ProjectProposalRecord[] }> {
  const qs = new URLSearchParams();
  if (params?.status && params.status !== 'all') qs.set('status_filter', params.status);
  if (params?.category && params.category !== 'all') qs.set('category', params.category);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return authorizedJson(`/api/governance/projects/${encodeURIComponent(projectId)}/approvals${suffix}`, accessToken);
}

export async function createGovernanceProposal(
  accessToken: string,
  projectId: string,
  payload: {
    title: string;
    description: string;
    category: ProposalCategory;
    required_approver: 'client' | 'freelancer' | 'both';
    proposed_value?: Record<string, unknown> | string;
    idempotency_key?: string;
  },
): Promise<{ duplicate: boolean; proposal: ProjectProposalRecord }> {
  return authorizedJson(`/api/governance/projects/${encodeURIComponent(projectId)}/proposals`, accessToken, {
    method: 'POST',
    body: payload,
  });
}

export async function reviewGovernanceProposal(
  accessToken: string,
  proposalId: string,
  decision: 'approved' | 'rejected' | 'changes_requested',
  review_comments = '',
  expected_version?: number,
): Promise<{ proposal: ProjectProposalRecord; sync?: unknown }> {
  return authorizedJson(`/api/governance/proposals/${encodeURIComponent(proposalId)}/review`, accessToken, {
    method: 'POST',
    body: { decision, review_comments, ...(expected_version ? { expected_version } : {}) },
  });
}

export async function fetchProjectSyncState(
  accessToken: string,
  projectId: string,
): Promise<{ sync_state: ProjectSyncStateRecord }> {
  return authorizedJson(`/api/governance/projects/${encodeURIComponent(projectId)}/sync`, accessToken);
}

export async function triggerProjectSync(
  accessToken: string,
  projectId: string,
  force = true,
): Promise<{ duplicate_sync: boolean; sync_state: ProjectSyncStateRecord }> {
  return authorizedJson(`/api/governance/projects/${encodeURIComponent(projectId)}/sync`, accessToken, {
    method: 'POST',
    body: { force },
  });
}

export async function fetchProjectDecisions(
  accessToken: string,
  projectId: string,
): Promise<{ decisions: ProjectDecisionVersionRecord[] }> {
  return authorizedJson(`/api/governance/projects/${encodeURIComponent(projectId)}/decisions`, accessToken);
}

export async function fetchProjectAutonomy(
  accessToken: string,
  projectId: string,
): Promise<{ autonomy: ProjectAutonomySettingsRecord }> {
  return authorizedJson(`/api/governance/projects/${encodeURIComponent(projectId)}/autonomy`, accessToken);
}

export async function updateProjectAutonomy(
  accessToken: string,
  projectId: string,
  autonomy_level: AutonomyLevel,
  allowed_automated_actions: string[] = [],
): Promise<{ autonomy: ProjectAutonomySettingsRecord }> {
  return authorizedJson(`/api/governance/projects/${encodeURIComponent(projectId)}/autonomy`, accessToken, {
    method: 'PUT',
    body: { autonomy_level, allowed_automated_actions },
  });
}

export async function fetchAiAuditLogs(
  accessToken: string,
  projectId: string,
): Promise<{ audit_logs: AiActionAuditLogRecord[] }> {
  return authorizedJson(`/api/governance/projects/${encodeURIComponent(projectId)}/audit-logs`, accessToken);
}

// --- Phase 10: Intelligent Solution Discovery Engine ---

export async function fetchDiscoveryHealth(accessToken: string) {
  return authorizedJson<import('../types/solutionDiscovery').DiscoveryHealth>(
    '/api/discovery/health',
    accessToken,
  );
}

export async function runSolutionDiscoverySearch(
  accessToken: string,
  projectId: string,
  payload: {
    problem_statement: string;
    categories: import('../types/solutionDiscovery').DiscoveryCategory[];
    max_results_per_category?: number;
    include_ai_only_fallback?: boolean;
  },
) {
  return authorizedJson<import('../types/solutionDiscovery').DiscoverySearchResponse>(
    `/api/discovery/projects/${encodeURIComponent(projectId)}/search`,
    accessToken,
    {
      method: 'POST',
      body: payload,
    },
  );
}

export async function fetchDiscoverySessions(accessToken: string, projectId: string) {
  return authorizedJson<{
    project_id: string;
    sessions: import('../types/solutionDiscovery').DiscoverySessionRecord[];
  }>(`/api/discovery/projects/${encodeURIComponent(projectId)}/sessions`, accessToken);
}

export async function fetchDiscoveryResults(
  accessToken: string,
  projectId: string,
  options?: { sessionId?: string; category?: string; bookmarkedOnly?: boolean },
) {
  const params = new URLSearchParams();
  if (options?.sessionId) params.set('session_id', options.sessionId);
  if (options?.category && options.category !== 'all') params.set('category', options.category);
  if (options?.bookmarkedOnly) params.set('bookmarked_only', 'true');
  const qs = params.toString() ? `?${params.toString()}` : '';
  return authorizedJson<{
    project_id: string;
    results: import('../types/solutionDiscovery').DiscoveryResultRecord[];
    recommendations: import('../types/solutionDiscovery').DiscoveryRecommendationRecord[];
  }>(`/api/discovery/projects/${encodeURIComponent(projectId)}/results${qs}`, accessToken);
}

export async function toggleDiscoveryBookmark(
  accessToken: string,
  resultId: string,
  note = '',
) {
  return authorizedJson<{ result_id: string; bookmarked: boolean }>(
    `/api/discovery/results/${encodeURIComponent(resultId)}/bookmark`,
    accessToken,
    { method: 'POST', body: { note } },
  );
}

export async function shareDiscoveryReference(
  accessToken: string,
  resultId: string,
  target_channel: 'project_chat' | 'dual_agent' | 'proposal',
  note = '',
) {
  return authorizedJson<{ shared: Record<string, unknown>; auto_approved: boolean }>(
    `/api/discovery/results/${encodeURIComponent(resultId)}/share`,
    accessToken,
    { method: 'POST', body: { target_channel, note } },
  );
}

export async function analyzeDiscoveryReference(
  accessToken: string,
  resultId: string,
  focus_question = '',
) {
  return authorizedJson<{
    result_id: string;
    analysis: import('../types/solutionDiscovery').DiscoveryDeepAnalysis;
  }>(`/api/discovery/results/${encodeURIComponent(resultId)}/analyze`, accessToken, {
    method: 'POST',
    body: { focus_question },
  });
}

export async function createProposalFromDiscoveryResult(
  accessToken: string,
  resultId: string,
  payload: { title?: string; rationale?: string; expected_impact?: string },
) {
  return authorizedJson<{ proposal: Record<string, unknown>; requires_human_approval: boolean }>(
    `/api/discovery/results/${encodeURIComponent(resultId)}/proposal`,
    accessToken,
    { method: 'POST', body: payload },
  );
}

// --- Phase 11: Reports, Progress & Unified Notifications ---

export async function fetchProjectProgress(accessToken: string, projectId: string) {
  return authorizedJson<{
    project_id: string;
    project_title: string;
    progress: import('../types/phase11').ProjectProgressMetrics;
  }>(`/api/projects/${encodeURIComponent(projectId)}/progress`, accessToken);
}

export async function fetchProjectReportOverview(
  accessToken: string,
  projectId: string,
  reportType: import('../types/phase11').ReportType = 'complete_project',
) {
  return authorizedJson<{
    project_id: string;
    report_data: Record<string, any>;
    history: import('../types/phase11').ProjectReportRecord[];
  }>(
    `/api/reports/projects/${encodeURIComponent(projectId)}?report_type=${encodeURIComponent(reportType)}`,
    accessToken,
  );
}

export async function generateProjectReport(
  accessToken: string,
  projectId: string,
  report_type: import('../types/phase11').ReportType,
  title?: string,
) {
  return authorizedJson<{
    report: import('../types/phase11').ProjectReportRecord;
    pdf_size_bytes: number;
  }>(`/api/reports/projects/${encodeURIComponent(projectId)}/generate`, accessToken, {
    method: 'POST',
    body: { report_type, title },
  });
}

export async function downloadProjectReportPdf(accessToken: string, reportId: string) {
  const baseUrl = ensureBackendUrlConfigured('Report download unavailable');
  const resp = await fetch(`${baseUrl}/api/reports/${encodeURIComponent(reportId)}/download`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!resp.ok) {
    throw new Error(`Failed to download report PDF (${resp.status}).`);
  }
  return resp.blob();
}

export async function fetchUserNotifications(
  accessToken: string,
  options?: { category?: string; unreadOnly?: boolean; limit?: number; offset?: number },
) {
  const params = new URLSearchParams();
  if (options?.category && options.category !== 'all') params.set('category', options.category);
  if (options?.unreadOnly) params.set('unread_only', 'true');
  if (options?.limit) params.set('limit', String(options.limit));
  if (options?.offset) params.set('offset', String(options.offset));
  const qs = params.toString() ? `?${params.toString()}` : '';
  return authorizedJson<{
    notifications: import('../types/phase11').UserNotificationRecord[];
    count: number;
  }>(`/api/notifications${qs}`, accessToken);
}

export async function fetchUnreadNotificationCount(accessToken: string) {
  return authorizedJson<{ unread_count: number }>('/api/notifications/unread-count', accessToken);
}

export async function markNotificationRead(accessToken: string, notificationId: string) {
  return authorizedJson<{ notification: import('../types/phase11').UserNotificationRecord }>(
    `/api/notifications/${encodeURIComponent(notificationId)}/read`,
    accessToken,
    { method: 'PATCH' },
  );
}

export async function markAllNotificationsRead(accessToken: string) {
  return authorizedJson<{ updated_count: number }>('/api/notifications/mark-all-read', accessToken, {
    method: 'POST',
  });
}

export async function deleteUserNotification(accessToken: string, notificationId: string) {
  return authorizedJson<{ deleted: boolean }>(
    `/api/notifications/${encodeURIComponent(notificationId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function fetchPhase11NotificationPreferences(accessToken: string) {
  return authorizedJson<{
    preferences: import('../types/phase11').NotificationPreferencesRecord;
  }>('/api/notifications/preferences', accessToken);
}

export async function savePhase11NotificationPreferences(
  accessToken: string,
  prefs: import('../types/phase11').NotificationPreferencesRecord,
) {
  return authorizedJson<{
    preferences: import('../types/phase11').NotificationPreferencesRecord;
  }>('/api/notifications/preferences', accessToken, {
    method: 'PUT',
    body: prefs,
  });
}

export async function fetchNotificationDeliveryStatus(accessToken: string) {
  return authorizedJson<import('../types/phase11').NotificationDeliveryStatusResponse>(
    '/api/notifications/delivery-status',
    accessToken,
  );
}

// --- Chat Interface Phase 1: WhatsApp-Style Client Workspace ---

export async function fetchConnectedFreelancers(accessToken: string) {
  return authorizedJson<{
    connections: import('../types/clientWorkspace').ConnectedFreelancerItem[];
  }>('/api/client/connected-freelancers', accessToken);
}

export interface ConnectedClientItem {
  client_id: string;
  full_name: string;
  username: string;
  avatar_url?: string | null;
  location?: string;
  project_id: string;
  project_title: string;
  project_status: string;
  connection_status: string;
  conversation_id?: string | null;
  has_messages: boolean;
  last_message_preview: string;
  last_message_at: string;
  unread_count: number;
}

export async function fetchConnectedClients(accessToken: string) {
  return authorizedJson<{
    connections: ConnectedClientItem[];
  }>('/api/freelancer/connected-clients', accessToken);
}

// ============================================================================
// Independent 1:1 Direct Human-to-Human Chats (no project/connection needed)
// ============================================================================
export interface DirectChatUser {
  id: string;
  username: string;
  full_name: string;
  avatar_url?: string | null;
  role: 'client' | 'freelancer';
  primary_skill?: string | null;
  location?: string | null;
}

export interface DirectMessageItem {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string;
  is_read: boolean;
  created_at: string;
}

export interface DirectConversationSummary {
  id: string;
  conversation_type: 'direct';
  other_user: DirectChatUser;
  last_message?: DirectMessageItem | null;
  last_message_at?: string | null;
  unread_count: number;
  created_at?: string;
  updated_at?: string;
}

export function fetchDirectChatUsers(accessToken: string, search = '', limit = 30) {
  const qs = new URLSearchParams({ limit: String(limit) });
  if (search.trim()) qs.set('search', search.trim());
  return authorizedJson<{ users: DirectChatUser[] }>(
    `/api/direct-chats/users?${qs.toString()}`,
    accessToken,
  );
}

export function fetchDirectConversations(accessToken: string) {
  return authorizedJson<{ conversations: DirectConversationSummary[] }>(
    '/api/direct-chats',
    accessToken,
  );
}

export function createOrGetDirectConversation(accessToken: string, targetUserId: string) {
  return authorizedJson<{ conversation: DirectConversationSummary; created: boolean }>(
    '/api/direct-chats',
    accessToken,
    { method: 'POST', body: { target_user_id: targetUserId } },
  );
}

export function fetchDirectMessages(accessToken: string, conversationId: string, limit = 100) {
  return authorizedJson<{
    conversation_id: string;
    other_user?: DirectChatUser | null;
    messages: DirectMessageItem[];
  }>(`/api/direct-chats/${encodeURIComponent(conversationId)}/messages?limit=${limit}`, accessToken);
}

export function sendDirectMessage(accessToken: string, conversationId: string, content: string) {
  return authorizedJson<{ message: DirectMessageItem }>(
    `/api/direct-chats/${encodeURIComponent(conversationId)}/messages`,
    accessToken,
    { method: 'POST', body: { content } },
  );
}

export function markDirectConversationRead(accessToken: string, conversationId: string) {
  return authorizedJson<{ updated: boolean }>(
    `/api/direct-chats/${encodeURIComponent(conversationId)}/read`,
    accessToken,
    { method: 'PATCH' },
  );
}

export interface ClientAiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at?: string;
}

export function fetchClientAiHistoryForFreelancer(accessToken: string, clientId: string) {
  return authorizedJson<{
    conversation_id: string;
    client: { id: string; username: string; full_name: string; avatar_url?: string | null };
    shared_projects_count: number;
    messages: ClientAiChatMessage[];
  }>(`/api/direct-chats/client-ai/${encodeURIComponent(clientId)}/history`, accessToken);
}

export function sendClientAiChatForFreelancer(
  accessToken: string,
  clientId: string,
  message: string,
) {
  return authorizedJson<{
    conversation_id: string;
    reply: string;
    model: string;
    message: ClientAiChatMessage;
  }>(`/api/direct-chats/client-ai/${encodeURIComponent(clientId)}/chat`, accessToken, {
    method: 'POST',
    body: { message },
  });
}

export async function chatWithFreelancerAiAsClient(
  accessToken: string,
  payload: {
    project_id: string;
    freelancer_id: string;
    message: string;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  },
) {
  return authorizedJson<import('../types/clientWorkspace').ClientToFreelancerAiResponse>(
    '/api/client/freelancer-ai/chat',
    accessToken,
    { method: 'POST', body: payload },
  );
}

export async function fetchFreelancerAiConversationAsClient(
  accessToken: string,
  projectId: string,
  freelancerId: string,
) {
  const qs = new URLSearchParams({ project_id: projectId, freelancer_id: freelancerId }).toString();
  return authorizedJson<import('../types/clientWorkspace').FreelancerAiClientConversationResponse>(
    `/api/client/freelancer-ai/conversation?${qs}`,
    accessToken,
  );
}

export async function clearFreelancerAiConversationAsClient(
  accessToken: string,
  projectId: string,
  freelancerId: string,
) {
  const qs = new URLSearchParams({ project_id: projectId, freelancer_id: freelancerId }).toString();
  return authorizedJson<{
    cleared: boolean;
    discovery_state: import('../types/clientWorkspace').ProjectDiscoveryState;
  }>(`/api/client/freelancer-ai/conversation?${qs}`, accessToken, { method: 'DELETE' });
}

export async function confirmFreelancerAiProjectBrief(
  accessToken: string,
  payload: {
    project_id: string;
    freelancer_id: string;
    project?: string;
    business?: string;
    objective?: string;
    features?: string[];
    payment_requirements?: string;
    design_preferences?: string;
    brand_colours?: string;
    budget?: string;
    deadline?: string;
    notes?: string;
  },
) {
  return authorizedJson<{
    confirmed: boolean;
    brief: import('../types/clientWorkspace').StructuredProjectBrief;
    discovery_state: import('../types/clientWorkspace').ProjectDiscoveryState;
    saved_requirements_count: number;
    message?: { content: string };
  }>('/api/client/freelancer-ai/brief/confirm', accessToken, { method: 'POST', body: payload });
}

export async function streamFreelancerAiAsClient(
  accessToken: string,
  payload: {
    project_id: string;
    freelancer_id: string;
    message: string;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  },
  onChunk: (chunk: import('../types/aiTwin').NdjsonStreamChunk<unknown, unknown>) => void,
  signal?: AbortSignal,
) {
  return consumeAuthorizedNdjsonStream<unknown, unknown>(
    '/api/client/freelancer-ai/chat/stream',
    accessToken,
    payload,
    onChunk,
    signal,
  );
}

// --- Phase 16: Independent Personal AI Clones & Unified Memory Management ---

export async function fetchPersonalCloneOverview(accessToken: string, includeArchived = false) {
  const qs = includeArchived ? '?include_archived=true' : '';
  return authorizedJson<import('../types/personalClone').PersonalCloneOverviewResponse>(
    `/api/ai/personal-clone/profile${qs}`,
    accessToken,
  );
}

export async function updatePersonalCloneProfile(
  accessToken: string,
  payload: Partial<{
    ai_name: string;
    communication_style: string;
    preferred_response_length: 'concise' | 'balanced' | 'detailed';
    preferred_tone: 'professional' | 'balanced' | 'casual';
    preferred_language: string;
    preferred_working_hours: string;
  }>,
) {
  return authorizedJson<{ profile: import('../types/personalClone').PersonalCloneProfile }>(
    '/api/ai/personal-clone/profile',
    accessToken,
    { method: 'PUT', body: payload },
  );
}

export async function createPersonalCloneMemory(
  accessToken: string,
  payload: {
    memory_category: string;
    content: string;
    title?: string;
    is_confirmed?: boolean;
    privacy_status?: 'private' | 'project_shareable';
    memory_scope?: 'temporary_project' | 'permanent_personal' | 'project_design' | 'general_habit';
  },
) {
  return authorizedJson<{ memory: import('../types/personalClone').UnifiedPersonalMemory }>(
    '/api/ai/personal-clone/memories',
    accessToken,
    { method: 'POST', body: payload },
  );
}

export async function patchPersonalCloneMemory(
  accessToken: string,
  memoryId: string,
  payload: {
    content?: string;
    memory_category?: string;
    is_confirmed?: boolean;
    privacy_status?: 'private' | 'project_shareable';
    memory_scope?: 'temporary_project' | 'permanent_personal' | 'project_design' | 'general_habit';
    reject?: boolean;
    archive?: boolean;
  },
) {
  return authorizedJson<{ memory: import('../types/personalClone').UnifiedPersonalMemory }>(
    `/api/ai/personal-clone/memories/${encodeURIComponent(memoryId)}`,
    accessToken,
    { method: 'PATCH', body: payload },
  );
}

export async function resolvePersonalMemoryConflict(
  accessToken: string,
  memoryId: string,
  resolution: 'replace_old' | 'project_only' | 'keep_old',
) {
  return authorizedJson<{
    resolved: boolean;
    resolution: string;
    memory: import('../types/personalClone').UnifiedPersonalMemory;
  }>(
    `/api/ai/personal-clone/memories/${encodeURIComponent(memoryId)}/resolve-conflict`,
    accessToken,
    { method: 'POST', body: { resolution } },
  );
}

export async function analyzePersonalReference(
  accessToken: string,
  payload: {
    source_kind: 'website_url' | 'github_repo' | 'portfolio_link' | 'document' | 'project_description' | 'screenshot';
    source_url?: string;
    source_label?: string;
    text_content?: string;
    project_id?: string | null;
    authorized_by_owner: boolean;
  },
) {
  return authorizedJson<import('../types/personalClone').ReferenceAnalysisResponse>(
    '/api/ai/personal-clone/analyze-reference',
    accessToken,
    { method: 'POST', body: payload },
  );
}

export async function analyzePersonalZipOrDoc(
  accessToken: string,
  file: File,
  authorizedByOwner: boolean,
  notes = '',
) {
  const form = new FormData();
  form.append('file', file);
  form.append('authorized_by_owner', String(authorizedByOwner));
  if (notes.trim()) form.append('notes', notes.trim());
  const res = await fetch(`${getBaseUrl()}/api/ai/personal-clone/analyze-zip`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(String((errBody as { detail?: string }).detail || `Request failed (${res.status})`));
  }
  return (await res.json()) as import('../types/personalClone').ReferenceAnalysisResponse;
}

export async function deletePersonalCloneMemory(accessToken: string, memoryId: string) {
  return authorizedJson<{ deleted: boolean; memory_id: string }>(
    `/api/ai/personal-clone/memories/${encodeURIComponent(memoryId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function fetchAllClientFacts(accessToken: string) {
  return authorizedJson<{
    confirmed: import('../types/clientWorkspace').ClientMemoryFact[];
    unconfirmed: import('../types/clientWorkspace').ClientMemoryFact[];
  }>('/api/client/ai-twin/facts/all', accessToken);
}

export async function updateClientFact(
  accessToken: string,
  factId: string,
  payload: {
    is_confirmed?: boolean;
    is_shareable_with_freelancer?: boolean;
    content?: string;
    status_label?: string;
  },
) {
  return authorizedJson<{ fact: import('../types/clientWorkspace').ClientMemoryFact }>(
    `/api/client/ai-twin/facts/${encodeURIComponent(factId)}`,
    accessToken,
    { method: 'PATCH', body: payload },
  );
}

export async function deleteClientFact(accessToken: string, factId: string) {
  return authorizedJson<{ deleted: boolean; fact_id: string }>(
    `/api/client/ai-twin/facts/${encodeURIComponent(factId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

// --- Network Stories ---

export async function fetchNetworkStories(accessToken: string) {
  return authorizedJson<{
    stories: import('../types/clientWorkspace').NetworkStoryItem[];
  }>('/api/stories/network', accessToken);
}

export async function createNetworkStory(accessToken: string, caption: string, file?: File | null) {
  const baseUrl = ensureBackendUrlConfigured('Story creation unavailable');
  const formData = new FormData();
  formData.append('caption', caption);
  if (file) formData.append('file', file);
  const resp = await fetch(`${baseUrl}/api/stories`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: formData,
  });
  if (!resp.ok) {
    const detail = await parseErrorDetail(resp, `Failed to create story (${resp.status}).`);
    throw new ApiError(detail, resp.status);
  }
  return parseJsonOrThrowHtmlError<{ story: Record<string, unknown> }>(resp, '/api/stories');
}

export async function markStoryViewed(accessToken: string, storyId: string) {
  return authorizedJson<{ viewed: boolean; story_id: string }>(
    `/api/stories/${encodeURIComponent(storyId)}/view`,
    accessToken,
    { method: 'POST' },
  );
}

export async function deleteNetworkStory(accessToken: string, storyId: string) {
  return authorizedJson<{ deleted: boolean; story_id: string }>(
    `/api/stories/${encodeURIComponent(storyId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function fetchStoryHighlights(accessToken: string) {
  return authorizedJson<{
    highlights: import('../types/clientWorkspace').StoryHighlightCollection[];
  }>('/api/stories/highlights', accessToken);
}

export async function createStoryHighlight(
  accessToken: string,
  title: string,
  storyId?: string | null,
) {
  const cleanToken = typeof accessToken === 'string' ? accessToken.trim() : '';
  if (!cleanToken || cleanToken === 'undefined' || cleanToken === 'null') {
    throw new ApiError('Your session has expired. Please log in again.', 401);
  }
  const baseUrl = ensureBackendUrlConfigured('Highlight creation unavailable');
  const formData = new FormData();
  formData.append('title', title);
  if (storyId) formData.append('story_id', storyId);
  const resp = await fetch(`${baseUrl}/api/stories/highlights`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Authorization: `Bearer ${cleanToken}` },
    body: formData,
  });
  if (!resp.ok) {
    const detail = await parseErrorDetail(resp, `Failed to create highlight (${resp.status}).`);
    throw new ApiError(detail, resp.status);
  }
  return parseJsonOrThrowHtmlError<{
    highlight: import('../types/clientWorkspace').StoryHighlightCollection;
  }>(resp, '/api/stories/highlights');
}

export async function addStoryToHighlight(
  accessToken: string,
  highlightId: string,
  storyId: string,
) {
  const cleanToken = typeof accessToken === 'string' ? accessToken.trim() : '';
  if (!cleanToken || cleanToken === 'undefined' || cleanToken === 'null') {
    throw new ApiError('Your session has expired. Please log in again.', 401);
  }
  const baseUrl = ensureBackendUrlConfigured('Highlight update unavailable');
  const formData = new FormData();
  formData.append('story_id', storyId);
  const resp = await fetch(
    `${baseUrl}/api/stories/highlights/${encodeURIComponent(highlightId)}/items`,
    {
      method: 'POST',
      redirect: 'manual',
      headers: { Authorization: `Bearer ${cleanToken}` },
      body: formData,
    },
  );
  if (!resp.ok) {
    const detail = await parseErrorDetail(resp, `Failed to add story to highlight (${resp.status}).`);
    throw new ApiError(detail, resp.status);
  }
  return parseJsonOrThrowHtmlError<{
    item: import('../types/clientWorkspace').StoryHighlightItem;
  }>(resp, `/api/stories/highlights/${highlightId}/items`);
}

export async function removeStoryFromHighlight(
  accessToken: string,
  highlightId: string,
  itemId: string,
) {
  return authorizedJson<{ deleted: boolean; item_id: string }>(
    `/api/stories/highlights/${encodeURIComponent(highlightId)}/items/${encodeURIComponent(itemId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function deleteStoryHighlight(accessToken: string, highlightId: string) {
  return authorizedJson<{ deleted: boolean; highlight_id: string }>(
    `/api/stories/highlights/${encodeURIComponent(highlightId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

// --- Social Network: Follows, Experience, Posts & Videos ---

export function fetchSocialProfileStats(accessToken: string, userId: string) {
  return authorizedJson<import('../types/social').SocialProfileStats>(
    `/api/social/profiles/${encodeURIComponent(userId)}/stats`,
    accessToken,
  );
}

export function followMember(accessToken: string, targetUserId: string) {
  return authorizedJson<{ following: boolean; target_user_id: string; followers_count: number }>(
    `/api/social/follow/${encodeURIComponent(targetUserId)}`,
    accessToken,
    { method: 'POST' },
  );
}

export function unfollowMember(accessToken: string, targetUserId: string) {
  return authorizedJson<{ following: boolean; target_user_id: string; followers_count: number }>(
    `/api/social/follow/${encodeURIComponent(targetUserId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export function fetchProfileFollowers(accessToken: string, userId: string) {
  return authorizedJson<{ users: import('../types/social').FollowUserItem[] }>(
    `/api/social/profiles/${encodeURIComponent(userId)}/followers`,
    accessToken,
  );
}

export function fetchProfileFollowing(accessToken: string, userId: string) {
  return authorizedJson<{ users: import('../types/social').FollowUserItem[] }>(
    `/api/social/profiles/${encodeURIComponent(userId)}/following`,
    accessToken,
  );
}

export function fetchWorkExperience(accessToken: string, userId: string) {
  return authorizedJson<{ experience: import('../types/social').WorkExperienceItem[] }>(
    `/api/social/profiles/${encodeURIComponent(userId)}/experience`,
    accessToken,
  );
}

export function createWorkExperience(
  accessToken: string,
  payload: {
    company: string;
    role_title: string;
    employment_type?: string;
    start_date?: string;
    end_date?: string;
    is_current?: boolean;
    responsibilities?: string;
    achievements?: string;
    skills?: string[];
  },
) {
  return authorizedJson<{ item: import('../types/social').WorkExperienceItem }>(
    '/api/social/experience',
    accessToken,
    { method: 'POST', body: payload },
  );
}

export function deleteWorkExperience(accessToken: string, expId: string) {
  return authorizedJson<{ deleted: boolean; id: string }>(
    `/api/social/experience/${encodeURIComponent(expId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export function fetchProfilePosts(accessToken: string, userId: string) {
  return authorizedJson<{ posts: import('../types/social').SocialPostItem[] }>(
    `/api/social/profiles/${encodeURIComponent(userId)}/posts`,
    accessToken,
  );
}

export function createSocialPost(
  accessToken: string,
  payload: {
    post_type: 'update' | 'project' | 'achievement' | 'showcase';
    title?: string;
    content: string;
    media_url?: string | null;
    media_type?: 'text' | 'image' | 'video';
    related_project_title?: string | null;
  },
) {
  return authorizedJson<{ post: import('../types/social').SocialPostItem }>(
    '/api/social/posts',
    accessToken,
    { method: 'POST', body: payload },
  );
}

export function deleteSocialPost(accessToken: string, postId: string) {
  return authorizedJson<{ deleted: boolean; id: string }>(
    `/api/social/posts/${encodeURIComponent(postId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export function togglePostLike(accessToken: string, postId: string) {
  return authorizedJson<{ liked: boolean; likes_count: number }>(
    `/api/social/posts/${encodeURIComponent(postId)}/like`,
    accessToken,
    { method: 'POST' },
  );
}

export function addPostComment(accessToken: string, postId: string, content: string) {
  return authorizedJson<{ comment: import('../types/social').SocialPostComment }>(
    `/api/social/posts/${encodeURIComponent(postId)}/comments`,
    accessToken,
    { method: 'POST', body: { content } },
  );
}

export function fetchProfileVideos(accessToken: string, userId: string) {
  return authorizedJson<{ videos: import('../types/social').FreelancerVideoItem[] }>(
    `/api/social/profiles/${encodeURIComponent(userId)}/videos`,
    accessToken,
  );
}

export function createProfileVideo(
  accessToken: string,
  payload: {
    title: string;
    description?: string;
    category?: string;
    video_url: string;
    thumbnail_url?: string | null;
    duration_seconds?: number | null;
  },
) {
  return authorizedJson<{ video: import('../types/social').FreelancerVideoItem }>(
    '/api/social/videos',
    accessToken,
    { method: 'POST', body: payload },
  );
}

export function deleteProfileVideo(accessToken: string, videoId: string) {
  return authorizedJson<{ deleted: boolean; id: string }>(
    `/api/social/videos/${encodeURIComponent(videoId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}
