export type ProjectStatus = 'draft' | 'clarifying' | 'in_review' | 'active' | 'completed' | 'archived';
export type ProjectVisibility = 'private' | 'invited' | 'public';
export type InvitationStatus = 'invited' | 'accepted' | 'declined' | 'removed';
export type SkillLevel = 'beginner' | 'intermediate' | 'advanced' | 'expert';
export type RequirementPriority = 'low' | 'medium' | 'high' | 'critical';
export type Phase3Bucket = 'profile-avatars' | 'project-attachments' | 'portfolio-media';

export interface ProjectClientSummary {
  id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  bio?: string | null;
  location?: string | null;
}

export interface Project {
  id: string;
  client_id: string;
  project_title: string;
  description: string;
  status: ProjectStatus;
  origin_channel: string;
  budget_min: number | null;
  budget_max: number | null;
  currency: string;
  deadline: string | null;
  category: string;
  visibility: ProjectVisibility;
  created_at: string;
  updated_at: string;
  assigned_freelancers?: ProjectMember[];
}

export interface ProjectRequirement {
  id: string;
  project_id: string;
  requirement_title: string;
  requirement_description: string;
  priority: RequirementPriority;
  confirmation_status: string;
  created_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectMember {
  id: string;
  project_id: string;
  user_id: string;
  member_role: 'client' | 'freelancer' | 'reviewer';
  invitation_status: InvitationStatus;
  invited_by: string | null;
  joined_at: string | null;
  created_at: string;
  updated_at: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  primary_skill?: string | null;
}

export interface ProjectDetailResponse {
  project: Project;
  requirements: ProjectRequirement[];
  members: ProjectMember[];
  client_profile?: ProjectClientSummary | null;
}

export interface ActivityLogItem {
  id: string;
  project_id: string | null;
  user_id: string | null;
  activity_type: string;
  activity_description: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface ClientDashboardResponse {
  total_projects: number;
  active_projects: number;
  completed_projects: number;
  draft_projects: number;
  pending_invitations_count: number;
  recent_projects: Project[];
  recent_activity: ActivityLogItem[];
}

export interface ClientCompanyProfile {
  id?: string;
  client_id?: string;
  company_name: string;
  company_description: string;
  website: string | null;
  industry: string;
  created_at?: string;
  updated_at?: string;
}

export interface FreelancerDashboardResponse {
  primary_skill: string | null;
  active_projects_count: number;
  completed_projects_count: number;
  total_assigned_projects: number;
  pending_invitations_count: number;
  skills_count: number;
  portfolio_count: number;
  pending_invitations: Array<ProjectMember & { project?: Project | null }>;
  assigned_projects: Array<Project & { invitation_status?: string; member_role?: string }>;
  recent_activity: ActivityLogItem[];
}

export interface ExploreProjectItem extends Project {
  invitation_status: InvitationStatus | null;
  member_role: string | null;
  joined_at: string | null;
  client_profile?: ProjectClientSummary | null;
}

export interface FreelancerSkill {
  id: string;
  freelancer_id: string;
  skill_name: string;
  skill_level: SkillLevel;
  created_at: string;
}

export interface PortfolioItem {
  id: string;
  freelancer_id: string;
  title: string;
  description: string;
  category: string;
  project_url: string | null;
  skills_used: string[];
  media_path: string | null;
  media_mime_type: string | null;
  signed_media_url?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectAttachmentItem {
  name: string;
  path: string;
  size: number | null;
  mimetype: string | null;
  created_at: string | null;
  signed_url: string | null;
}

export interface UploadedStorageObject {
  bucket: Phase3Bucket;
  path: string;
  filename: string;
  content_type: string;
  size: number;
  signed_url: string | null;
}

export interface ProjectCreateInput {
  project_title: string;
  description: string;
  category: string;
  budget_min?: number | null;
  budget_max?: number | null;
  currency: string;
  deadline?: string | null;
  visibility: ProjectVisibility;
  initial_requirements?: Array<{
    requirement_title: string;
    requirement_description: string;
    priority: RequirementPriority;
  }>;
}

export interface ProjectUpdateInput {
  project_title?: string;
  description?: string;
  category?: string;
  budget_min?: number | null;
  budget_max?: number | null;
  currency?: string;
  deadline?: string | null;
  visibility?: ProjectVisibility;
  status?: ProjectStatus;
}

export interface PublicFreelancerProfile {
  id: string;
  username: string;
  full_name: string | null;
  primary_skill: string | null;
  bio: string;
  location: string;
  avatar_url: string | null;
  profile_completion: number;
  skills: string[];
  structured_skills?: Array<{ id: string; skill_name: string; proficiency_level: SkillLevel }>;
  portfolio_preview?: PortfolioItem[];
  portfolio_count?: number;
}

export interface PublicFreelancerDetailResponse {
  profile: PublicFreelancerProfile;
  structured_skills: Array<{ id: string; skill_name: string; proficiency_level: SkillLevel }>;
  portfolio: PortfolioItem[];
}

export interface DiscoverClientRequirement {
  id: string;
  requirement_title: string;
  requirement_description: string;
  priority: RequirementPriority;
}

export interface DiscoverClientProject {
  id: string;
  client_id: string;
  project_title: string;
  description: string;
  category: string;
  status: string;
  budget_min: number | null;
  budget_max: number | null;
  currency: string;
  deadline: string | null;
  updated_at?: string;
  requirements: DiscoverClientRequirement[];
}

export interface DiscoverClientProfile {
  id: string;
  username: string;
  full_name: string | null;
  avatar_url: string | null;
  bio: string;
  location: string;
  skills: string[];
  profile_completion: number;
  company_name: string;
  industry: string;
  company_description: string;
  public_projects: DiscoverClientProject[];
}
