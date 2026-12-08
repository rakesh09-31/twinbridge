export type ReportType =
  | 'complete_project'
  | 'project_progress'
  | 'requirements'
  | 'communication_summary'
  | 'ai_activity'
  | 'approval_decision'
  | 'project_completion';

export const REPORT_TYPE_OPTIONS: Array<{ id: ReportType; label: string }> = [
  { id: 'complete_project', label: 'Complete Project Report' },
  { id: 'project_progress', label: 'Project Progress Report' },
  { id: 'requirements', label: 'Requirements Report' },
  { id: 'communication_summary', label: 'Communication Summary' },
  { id: 'ai_activity', label: 'AI Activity Report' },
  { id: 'approval_decision', label: 'Approval & Decision Report' },
  { id: 'project_completion', label: 'Project Completion Report' },
];

export interface ProjectProgressMetrics {
  project_id: string;
  overall_status: string;
  total_milestones: number;
  completed_milestones: number;
  pending_milestones: number;
  milestone_completion_pct: number | null;
  total_requirements: number;
  approved_requirements: number;
  pending_requirements: number;
  rejected_requirements: number;
  requirement_approval_pct: number | null;
  pending_approvals: number;
  approved_proposals: number;
  rejected_proposals: number;
  outstanding_decisions: number;
  open_conflicts: number;
  sync_health: string;
  last_activity_at: string | null;
}

export interface ProjectReportRecord {
  id: string;
  project_id: string;
  version: number;
  report_type: ReportType;
  title: string;
  status: string;
  pdf_path?: string;
  created_at: string;
  report_data: Record<string, any>;
}

export type NotificationCategory = 'project' | 'communication' | 'approval' | 'ai' | 'report';

export interface UserNotificationRecord {
  id: string;
  user_id: string;
  project_id: string | null;
  event_type: string;
  category?: NotificationCategory;
  channel: string;
  title: string;
  message: string;
  is_read: boolean;
  action_url?: string;
  created_at: string;
}

export interface NotificationPreferencesRecord {
  user_id?: string;
  in_app_enabled: boolean;
  email_enabled: boolean;
  whatsapp_enabled: boolean;
  notify_invitations: boolean;
  notify_project_updates: boolean;
  notify_incoming_messages: boolean;
  notify_approvals: boolean;
  notify_ai_updates: boolean;
  notify_reports: boolean;
  notify_milestones: boolean;
}

export interface NotificationDeliveryStatusResponse {
  providers: {
    in_app: { configured: boolean; status: string };
    email: { configured: boolean; provider: string; status: string };
    whatsapp: { configured: boolean; provider: string; status: string };
  };
  recent_logs: Array<{
    id: string;
    channel: string;
    provider: string;
    delivery_status: string;
    error_message?: string | null;
    created_at: string;
  }>;
}
