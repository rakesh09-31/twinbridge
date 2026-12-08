export const VOICE_MAX_BYTES = 15 * 1024 * 1024;
export const VOICE_ALLOWED_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mpeg',
  'audio/wav',
  'audio/mp4',
]);

export function isVoiceRecordingSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function validateVoiceAudioFile(file: { type: string; size: number }): string | null {
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();
  if (!VOICE_ALLOWED_MIMES.has(mime)) {
    return 'Unsupported audio format. Allowed: WebM, OGG, MP3/MPEG, WAV, MP4.';
  }
  if (file.size <= 0) {
    return 'Audio recording cannot be empty.';
  }
  if (file.size > VOICE_MAX_BYTES) {
    return 'Voice message exceeds the 15 MB limit.';
  }
  return null;
}

export function formatVoiceDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
