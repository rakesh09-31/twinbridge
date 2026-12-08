import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Bell,
  FileAudio,
  Loader2,
  Mail,
  MessageSquare,
  Mic,
  Phone,
  Play,
  Radio,
  Search,
  Send,
  Square,
  Trash2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import {
  connectWhatsAppNumber,
  fetchConversations,
  fetchNotificationPreferences,
  fetchUnifiedCommunications,
  fetchVoiceSignedUrl,
  fetchWhatsAppStatus,
  requestVoiceTranscription,
  sendProjectEmail,
  sendWhatsAppMessage,
  updateNotificationPreferences,
  uploadVoiceMessage,
} from '../services/api';
import type { UserRole } from '../types/auth';
import type { ConversationSummary } from '../types/chat';
import type {
  CommunicationChannel,
  NotificationPreferences,
  UnifiedCommunicationsResponse,
  WhatsAppStatusResponse,
} from '../types/communications';
import {
  formatVoiceDuration,
  isVoiceRecordingSupported,
  validateVoiceAudioFile,
} from '../utils/communications';

interface CommunicationsHubPageProps {
  portalRole: UserRole;
}

export function CommunicationsHubPage({ portalRole }: CommunicationsHubPageProps) {
  const { session } = useAuth();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [channelFilter, setChannelFilter] = useState<CommunicationChannel>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [hubData, setHubData] = useState<UnifiedCommunicationsResponse | null>(null);
  const [waStatus, setWaStatus] = useState<WhatsAppStatusResponse | null>(null);
  const [prefs, setPrefs] = useState<NotificationPreferences>({
    in_app_enabled: true,
    email_enabled: true,
    whatsapp_enabled: false,
    notify_invitations: true,
    notify_project_updates: true,
    notify_incoming_messages: true,
  });

  const [loading, setLoading] = useState(true);
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // WhatsApp form
  const [waPhone, setWaPhone] = useState('');
  const [waConsent, setWaConsent] = useState(false);
  const [waTo, setWaTo] = useState('');
  const [waText, setWaText] = useState('');
  const [sendingWa, setSendingWa] = useState(false);

  // Email form
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedPreviewUrl, setRecordedPreviewUrl] = useState<string | null>(null);
  const [uploadingVoice, setUploadingVoice] = useState(false);
  const [playingUrls, setPlayingUrls] = useState<Record<string, string>>({});

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const loadHub = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    try {
      const [convRes, commRes, waRes, prefRes] = await Promise.all([
        fetchConversations(session.access_token),
        fetchUnifiedCommunications(session.access_token, {
          project_id: selectedProjectId || undefined,
          channel: channelFilter,
        }),
        fetchWhatsAppStatus(session.access_token),
        fetchNotificationPreferences(session.access_token),
      ]);
      setConversations(convRes);
      if (!selectedProjectId && convRes.length > 0) {
        setSelectedProjectId(convRes[0].project_id);
      }
      setHubData(commRes);
      setWaStatus(waRes);
      setPrefs(prefRes);
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load Communication Hub.',
      });
    } finally {
      setLoading(false);
    }
  }, [channelFilter, selectedProjectId, session?.access_token]);

  useEffect(() => {
    void loadHub();
  }, [loadHub]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (recordedPreviewUrl) URL.revokeObjectURL(recordedPreviewUrl);
    };
  }, [recordedPreviewUrl]);

  const handleConnectWhatsApp = async (e: FormEvent) => {
    e.preventDefault();
    if (!session?.access_token) return;
    setStatusBanner(null);
    try {
      const res = await connectWhatsAppNumber(session.access_token, {
        phone_number: waPhone.trim(),
        display_name: 'WhatsApp',
        consent_granted: waConsent,
      });
      setStatusBanner({ type: 'success', text: res.configuration_note });
      await loadHub();
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to link WhatsApp number.',
      });
    }
  };

  const handleSendWhatsApp = async (e: FormEvent) => {
    e.preventDefault();
    if (!session?.access_token || !selectedProjectId) return;
    setSendingWa(true);
    setStatusBanner(null);
    try {
      const res = await sendWhatsAppMessage(session.access_token, {
        project_id: selectedProjectId,
        to_number: waTo.trim(),
        body_text: waText.trim(),
      });
      setStatusBanner({ type: res.sent ? 'success' : 'error', text: res.detail });
      setWaText('');
      await loadHub();
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'WhatsApp dispatch failed.',
      });
    } finally {
      setSendingWa(false);
    }
  };

  const handleSendEmail = async (e: FormEvent) => {
    e.preventDefault();
    if (!session?.access_token || !selectedProjectId) return;
    setSendingEmail(true);
    setStatusBanner(null);
    try {
      const res = await sendProjectEmail(session.access_token, {
        project_id: selectedProjectId,
        recipient_email: emailTo.trim(),
        subject: emailSubject.trim(),
        body_text: emailBody.trim(),
        notification_type: 'project_update',
      });
      setStatusBanner({ type: res.sent ? 'success' : 'error', text: res.detail });
      setEmailSubject('');
      setEmailBody('');
      await loadHub();
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Email dispatch failed.',
      });
    } finally {
      setSendingEmail(false);
    }
  };

  const startRecording = async () => {
    setStatusBanner(null);
    if (!isVoiceRecordingSupported()) {
      setStatusBanner({ type: 'error', text: 'Voice recording is not supported in this browser.' });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        setRecordedBlob(blob);
        setRecordedPreviewUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((t) => t.stop());
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecording(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Microphone permission denied.',
      });
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }
  };

  const cancelRecording = () => {
    stopRecording();
    setRecordedBlob(null);
    if (recordedPreviewUrl) {
      URL.revokeObjectURL(recordedPreviewUrl);
      setRecordedPreviewUrl(null);
    }
    setRecordingSeconds(0);
  };

  const handleUploadVoice = async () => {
    if (!session?.access_token || !selectedProjectId || !recordedBlob) return;
    const validationErr = validateVoiceAudioFile(recordedBlob);
    if (validationErr) {
      setStatusBanner({ type: 'error', text: validationErr });
      return;
    }
    setUploadingVoice(true);
    setStatusBanner(null);
    try {
      await uploadVoiceMessage(
        session.access_token,
        selectedProjectId,
        recordedBlob,
        `voice-note-${Date.now()}.webm`,
        recordingSeconds,
      );
      cancelRecording();
      setStatusBanner({ type: 'success', text: 'Voice message uploaded securely to private storage.' });
      await loadHub();
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Voice upload failed.',
      });
    } finally {
      setUploadingVoice(false);
    }
  };

  const handlePlayVoice = async (voiceId: string) => {
    if (!session?.access_token) return;
    try {
      const res = await fetchVoiceSignedUrl(session.access_token, voiceId);
      setPlayingUrls((prev) => ({ ...prev, [voiceId]: res.signed_url }));
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load signed audio URL.',
      });
    }
  };

  const handleTranscribeVoice = async (voiceId: string) => {
    if (!session?.access_token) return;
    try {
      const res = await requestVoiceTranscription(session.access_token, voiceId);
      setStatusBanner({ type: res.configured ? 'success' : 'error', text: res.detail });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Transcription request failed.',
      });
    }
  };

  const handleSavePrefs = async (next: NotificationPreferences) => {
    setPrefs(next);
    if (!session?.access_token) return;
    try {
      await updateNotificationPreferences(session.access_token, next);
      setStatusBanner({ type: 'success', text: 'Notification preferences saved.' });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save preferences.',
      });
    }
  };

  const filteredEvents = (hubData?.external_events ?? []).filter((ev) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      ev.body_text.toLowerCase().includes(q) ||
      (ev.subject || '').toLowerCase().includes(q) ||
      ev.sender_identifier.toLowerCase().includes(q) ||
      ev.recipient_identifier.toLowerCase().includes(q)
    );
  });

  const messagesPath = portalRole === 'client' ? '/client/messages' : '/freelancer/messages';

  return (
    <PortalLayout
      portalRole={portalRole}
      title="Communication Hub"
      subtitle="Unified project communications across Internal Chat, WhatsApp Business, Email, and Voice Messages."
    >
      <div className="space-y-6">
        {statusBanner && (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 text-xs font-medium ${
              statusBanner.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
                : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200'
            }`}
          >
            {statusBanner.text}
          </div>
        )}

        {/* Top Filter & Internal Chat Link */}
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <div className="flex flex-wrap items-center gap-2">
            {(['all', 'whatsapp', 'email', 'voice'] as CommunicationChannel[]).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setChannelFilter(ch)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${
                  channelFilter === ch
                    ? 'bg-violet-600 text-white'
                    : 'bg-sky-50 text-[#0F294A] hover:bg-sky-100 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                {ch}
              </button>
            ))}
            <Link
              to={messagesPath}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-sky-300"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Open Internal Chat
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by project"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="rounded-lg border border-sky-200 bg-sky-50/40 px-3 py-1.5 text-xs text-[#0B1F3A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="">All Authorized Projects</option>
              {conversations.map((c) => (
                <option key={c.project_id} value={c.project_id}>
                  {c.project?.project_title || c.project_id}
                </option>
              ))}
            </select>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search communications..."
                className="rounded-lg border border-sky-200 bg-sky-50/40 py-1.5 pl-8 pr-3 text-xs text-[#0B1F3A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
          </div>
        </section>

        {/* Channel Action Cards */}
        <div className="grid gap-6 lg:grid-cols-3">
          {/* WhatsApp Card */}
          <section className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A] dark:text-white">
                <Phone className="h-4 w-4 text-emerald-600" />
                WhatsApp Business
              </h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                  waStatus?.provider_configured
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {waStatus?.status_label || 'NOT CONFIGURED'}
              </span>
            </div>

            <form onSubmit={(e) => void handleConnectWhatsApp(e)} className="space-y-2.5 border-b border-slate-100 pb-4 dark:border-slate-800">
              <input
                type="tel"
                value={waPhone}
                onChange={(e) => setWaPhone(e.target.value)}
                placeholder="+919876543210"
                className="w-full rounded-lg border border-sky-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={waConsent}
                  onChange={(e) => setWaConsent(e.target.checked)}
                />
                I consent to link this WhatsApp number for project alerts.
              </label>
              <button
                type="submit"
                className="w-full rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                {waStatus?.account_linked ? 'Update Linked Number' : 'Connect WhatsApp'}
              </button>
            </form>

            <form onSubmit={(e) => void handleSendWhatsApp(e)} className="space-y-2">
              <input
                type="tel"
                value={waTo}
                onChange={(e) => setWaTo(e.target.value)}
                placeholder="Recipient +91..."
                required
                className="w-full rounded-lg border border-sky-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <textarea
                rows={2}
                value={waText}
                onChange={(e) => setWaText(e.target.value)}
                placeholder="Project update via WhatsApp..."
                required
                className="w-full rounded-lg border border-sky-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <button
                type="submit"
                disabled={sendingWa || !selectedProjectId}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F294A] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {sendingWa ? 'Sending...' : 'Send WhatsApp Update'}
              </button>
            </form>
          </section>

          {/* Email Card */}
          <section className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A] dark:text-white">
                <Mail className="h-4 w-4 text-blue-600" />
                Project Email
              </h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                  hubData?.providers.email_configured
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {hubData?.providers.email_configured ? 'CONFIGURED' : 'NOT CONFIGURED'}
              </span>
            </div>

            <form onSubmit={(e) => void handleSendEmail(e)} className="space-y-2.5">
              <input
                type="email"
                value={emailTo}
                onChange={(e) => setEmailTo(e.target.value)}
                placeholder="recipient@example.com"
                required
                className="w-full rounded-lg border border-sky-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <input
                type="text"
                value={emailSubject}
                onChange={(e) => setEmailSubject(e.target.value)}
                placeholder="Project update subject"
                required
                className="w-full rounded-lg border border-sky-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <textarea
                rows={4}
                value={emailBody}
                onChange={(e) => setEmailBody(e.target.value)}
                placeholder="Write project update email..."
                required
                className="w-full rounded-lg border border-sky-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <button
                type="submit"
                disabled={sendingEmail || !selectedProjectId}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {sendingEmail ? 'Sending...' : 'Send Project Email'}
              </button>
            </form>
          </section>

          {/* Voice Message Recorder Card */}
          <section className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A] dark:text-white">
                <Mic className="h-4 w-4 text-violet-600" />
                Voice Messages
              </h2>
              <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-[10px] font-bold text-violet-700">
                PRIVATE BUCKET
              </span>
            </div>

            <div className="rounded-xl border border-sky-100 bg-sky-50/40 p-3.5 text-center dark:border-slate-800 dark:bg-slate-900/50">
              <p className="font-mono text-lg font-bold text-[#0B1F3A] dark:text-white">
                {formatVoiceDuration(recordingSeconds)}
              </p>
              <div className="mt-3 flex items-center justify-center gap-2">
                {!recording ? (
                  <button
                    type="button"
                    onClick={() => void startRecording()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-700"
                  >
                    <Mic className="h-3.5 w-3.5" />
                    Record
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <Square className="h-3.5 w-3.5" />
                    Stop
                  </button>
                )}
                {(recording || recordedBlob) && (
                  <button
                    type="button"
                    onClick={cancelRecording}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Cancel
                  </button>
                )}
              </div>

              {recordedPreviewUrl && (
                <div className="mt-3 space-y-2">
                  <audio controls src={recordedPreviewUrl} className="w-full" />
                  <button
                    type="button"
                    disabled={uploadingVoice || !selectedProjectId}
                    onClick={() => void handleUploadVoice()}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {uploadingVoice ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Radio className="h-3.5 w-3.5" />}
                    {uploadingVoice ? 'Uploading...' : 'Send Voice Note'}
                  </button>
                </div>
              )}
            </div>

            {/* Notification Preferences */}
            <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#0B1F3A] dark:text-white">
                <Bell className="h-3.5 w-3.5" />
                Notification Preferences
              </p>
              {(
                [
                  ['in_app_enabled', 'In-App Alerts'],
                  ['email_enabled', 'Email Notifications'],
                  ['whatsapp_enabled', 'WhatsApp Notifications'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={prefs[key]}
                    onChange={(e) => void handleSavePrefs({ ...prefs, [key]: e.target.checked })}
                  />
                </label>
              ))}
            </div>
          </section>
        </div>

        {/* Communication History */}
        <section className="rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <h2 className="text-sm font-bold text-[#0B1F3A] dark:text-white">Project Communication History</h2>
          {loading ? (
            <div className="flex items-center gap-2 py-6 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading communications...
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {filteredEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-xl border border-slate-100 bg-sky-50/30 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900/50"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold uppercase text-blue-700">
                      {ev.channel} · {ev.direction}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {ev.delivery_status} · {new Date(ev.created_at).toLocaleString()}
                    </span>
                  </div>
                  {ev.subject && <p className="mt-1.5 font-semibold">{ev.subject}</p>}
                  <p className="mt-1 text-slate-700 dark:text-slate-300">{ev.body_text}</p>
                </div>
              ))}

              {(hubData?.voice_messages ?? []).map((vm) => (
                <div
                  key={vm.id}
                  className="rounded-xl border border-slate-100 bg-violet-50/30 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900/50"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold uppercase text-violet-700">
                      <FileAudio className="h-3 w-3" />
                      Voice Message
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Transcription: {vm.transcription_status} · {new Date(vm.created_at).toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {!playingUrls[vm.id] ? (
                      <button
                        type="button"
                        onClick={() => void handlePlayVoice(vm.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        <Play className="h-3 w-3" />
                        Load Audio
                      </button>
                    ) : (
                      <audio controls src={playingUrls[vm.id]} className="h-8" />
                    )}
                    <button
                      type="button"
                      onClick={() => void handleTranscribeVoice(vm.id)}
                      className="rounded-lg border border-violet-200 px-2.5 py-1 text-[11px] font-semibold text-violet-700 dark:border-violet-800 dark:text-violet-300"
                    >
                      Request Transcription
                    </button>
                  </div>
                </div>
              ))}

              {filteredEvents.length === 0 && (hubData?.voice_messages ?? []).length === 0 && (
                <p className="py-4 text-xs text-slate-500">
                  No WhatsApp, Email, or Voice events recorded for the current filter yet.
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </PortalLayout>
  );
}
