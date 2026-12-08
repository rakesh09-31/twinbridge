import type { ChatMessage, ConversationReadState, DeliveryStatus } from '../types/chat';

export const PHASE4_MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const PHASE4_ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/zip',
  'application/x-zip-compressed',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

export function validateChatMessageDraft(content: string, hasAttachments = false): string | null {
  const trimmed = content.trim();
  if (!trimmed && !hasAttachments) {
    return 'Please enter a message before sending.';
  }
  if (trimmed.length > 5000) {
    return 'Message cannot exceed 5,000 characters.';
  }
  return null;
}

export function validateChatAttachmentFile(file: { type: string; size: number }): string | null {
  if (file.size <= 0) {
    return 'Selected file is empty.';
  }
  if (file.size > PHASE4_MAX_ATTACHMENT_BYTES) {
    return 'Attachment exceeds the 25 MB limit.';
  }
  const normalizedType = file.type.split(';')[0].trim().toLowerCase();
  if (normalizedType.startsWith('audio/') || normalizedType.startsWith('video/')) {
    return 'Audio and video messages are not enabled in Phase 4.';
  }
  if (!PHASE4_ALLOWED_ATTACHMENT_MIMES.has(normalizedType)) {
    return `Unsupported file type (${normalizedType || 'unknown'}). Allowed: PNG, JPEG, WEBP, GIF, PDF, TXT, CSV, MD, JSON, ZIP, DOC/DOCX, XLSX.`;
  }
  return null;
}

export function mergeUniqueMessagesChronological(
  existing: ChatMessage[],
  incoming: ChatMessage[],
): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const msg of existing) {
    byId.set(msg.id, msg);
  }
  for (const msg of incoming) {
    const prev = byId.get(msg.id);
    byId.set(msg.id, prev ? { ...prev, ...msg } : msg);
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );
}

export function shouldGroupWithPrevious(prev: ChatMessage | undefined, curr: ChatMessage): boolean {
  if (!prev) return false;
  if (prev.sender_type === 'system' || curr.sender_type === 'system') return false;
  if (prev.sender_id !== curr.sender_id || prev.sender_type !== curr.sender_type) return false;
  const diffMs = new Date(curr.created_at).getTime() - new Date(prev.created_at).getTime();
  return diffMs >= 0 && diffMs <= 5 * 60 * 1000;
}

export function computeMessageDeliveryStatus(
  message: ChatMessage,
  readStates: ConversationReadState[],
  currentUserId: string,
): DeliveryStatus {
  const otherStates = readStates.filter((rs) => rs.user_id !== currentUserId);
  const msgTime = new Date(message.created_at).getTime();
  for (const rs of otherStates) {
    if (rs.last_read_at && new Date(rs.last_read_at).getTime() >= msgTime) {
      return 'read';
    }
  }
  for (const rs of otherStates) {
    if (rs.last_delivered_at && new Date(rs.last_delivered_at).getTime() >= msgTime) {
      return 'delivered';
    }
  }
  return message.delivery_status || 'sent';
}

export function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
