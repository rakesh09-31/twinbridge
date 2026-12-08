export type UserRole = 'client' | 'freelancer';

export interface UserProfile {
  id: string;
  username: string;
  full_name: string;
  email: string;
  mobile_number: string | null;
  role: UserRole | null;
  primary_skill: string | null;
  email_verified: boolean;
  phone_verified: boolean;
  avatar_url: string | null;
  bio: string;
  location: string;
  skills: string[];
  profile_completion?: number;
  created_at: string;
  updated_at: string;
}

export interface ProfileUpdateInput {
  full_name?: string;
  bio?: string;
  location?: string;
  primary_skill?: string;
  skills?: string[];
  avatar_url?: string;
}

export interface BackendVerifiedUser {
  id: string;
  username: string | null;
  email: string;
  mobile_number: string | null;
  role: UserRole | null;
  primary_skill: string | null;
  full_name: string | null;
  avatar_url: string | null;
  bio: string;
  location: string;
  skills: string[];
  email_verified: boolean;
  phone_verified: boolean;
  profile_completion: number;
}

export interface LoginApiResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  user: BackendVerifiedUser;
}

export interface AuthStatusResponse {
  supabase_configured: boolean;
  auth_provider: string;
}

export interface AuthCapabilitiesResponse {
  email_enabled: boolean;
  phone_enabled: boolean;
  email_autoconfirm: boolean;
  phone_autoconfirm: boolean;
  username_login_configured: boolean;
  sms_provider: string | null;
  message: string;
}

export interface UsernameAvailabilityResponse {
  username: string;
  available: boolean;
}

export interface RegisterApiPayload {
  full_name: string;
  username: string;
  email: string;
  password: string;
  mobile_number: string;
  role: UserRole;
  primary_skill?: string;
}

export interface RegisterApiResponse {
  id: string | null;
  username: string;
  email: string;
  role: UserRole;
  needs_email_verification: boolean;
  message: string;
}
