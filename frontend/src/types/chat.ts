export type MessageSenderType =
  | 'client'
  | 'client_ai_twin'
  | 'freelancer'
  | 'freelancer_ai_assistant'
  | 'external_contact'
  | 'system';

export type ChatMessageType = 'text' | 'file' | 'voice' | 'ai_response' | 'system';
export type DeliveryStatus = 'sent' | 'delivered' | 'read';

export interface ConversationParticipant {
  user_id: string;
  role: string;
  username: string | null;
  full_name: string | null;
  avatar_url?: string | null;
}

export interface ChatAttachment {
  id: string;
  message_id: string;
  file_name: string;
  file_url: string;
  file_type: string;
  file_size: number;
  uploaded_by: string | null;
  created_at: string;
  signed_url?: string | null;
}

export interface UploadedChatAttachmentDraft {
  bucket: 'project-attachments';
  file_name: string;
  file_url: string;
  file_type: string;
  file_size: number;
  signed_url: string | null;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  project_id: string;
  sender_id: string | null;
  sender_type: MessageSenderType;
  is_ai_generated: boolean;
  source_channel?: string;
  reply_to_message_id?: string | null;
  content: string;
  message_type: ChatMessageType;
  attachment_url?: string | null;
  created_at: string;
  updated_at?: string;
  sender_username?: string | null;
  sender_full_name?: string | null;
  sender_avatar_url?: string | null;
  attachments?: ChatAttachment[];
  delivery_status?: DeliveryStatus;
}

export interface ConversationProjectSummary {
  id: string;
  project_title: string;
  status: string;
  client_id: string;
  category: string;
}

export interface ConversationReadState {
  id?: string;
  conversation_id: string;
  user_id: string;
  last_read_message_id?: string | null;
  last_delivered_at: string;
  last_read_at: string | null;
}

export interface ConversationSummary {
  id: string;
  project_id: string;
  created_by: string | null;
  title: string | null;
  conversation_type: string;
  visibility_scope: string;
  status: string;
  created_at: string;
  updated_at: string;
  project?: ConversationProjectSummary | null;
  participants: ConversationParticipant[];
  last_message?: {
    id: string;
    sender_id: string | null;
    sender_type: MessageSenderType;
    content: string;
    message_type: ChatMessageType;
    created_at: string;
  } | null;
  unread_count: number;
}

export interface ConversationDetailResponse {
  conversation: ConversationSummary;
  project: ConversationProjectSummary | null;
  participants: ConversationParticipant[];
  read_states: ConversationReadState[];
}

export interface MessagesPageResponse {
  conversation_id: string;
  messages: ChatMessage[];
  has_more: boolean;
  oldest_timestamp: string | null;
  read_states: ConversationReadState[];
}

export interface UnreadCountsResponse {
  total_unread: number;
  by_conversation: Record<string, number>;
}
