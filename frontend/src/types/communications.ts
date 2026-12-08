export type CommunicationChannel = 'all' | 'whatsapp' | 'email' | 'voice';

export interface ExternalMessageEvent {
  id: string;
  project_id: string | null;
  channel: 'whatsapp' | 'email' | string;
  direction: 'inbound' | 'outbound' | string;
  external_event_id: string | null;
  sender_identifier: string;
  recipient_identifier: string;
  subject: string | null;
  body_text: string;
  delivery_status: string;
  created_at: string;
}

export interface VoiceMessageItem {
  id: string;
  project_id: string;
  conversation_id: string | null;
  sender_id: string;
  audio_url: string;
  transcription: string | null;
  transcription_status: string;
  created_at: string;
}

export interface VoiceExtractedFact {
  id: string;
  fact_category: string;
  fact_text: string;
  is_ai_generated: boolean;
  confirmation_status: 'unconfirmed' | 'confirmed' | 'rejected';
  created_at: string;
}

export interface NotificationPreferences {
  user_id?: string;
  in_app_enabled: boolean;
  email_enabled: boolean;
  whatsapp_enabled: boolean;
  notify_invitations: boolean;
  notify_project_updates: boolean;
  notify_incoming_messages: boolean;
}

export interface WhatsAppStatusResponse {
  provider: string;
  provider_configured: boolean;
  account_linked: boolean;
  account: {
    id: string;
    display_name: string;
    external_address_or_number: string;
    is_active: boolean;
  } | null;
  status_label: 'CONFIGURED' | 'NOT CONFIGURED' | string;
}

export interface UnifiedCommunicationsResponse {
  external_events: ExternalMessageEvent[];
  voice_messages: VoiceMessageItem[];
  providers: {
    whatsapp_configured: boolean;
    email_configured: boolean;
    transcription_configured: boolean;
  };
}
