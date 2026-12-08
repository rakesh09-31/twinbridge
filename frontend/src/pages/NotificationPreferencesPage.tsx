import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { DeliveryStatusIndicator } from '../components/phase11/DeliveryStatusIndicator';
import { NotificationPreferenceToggle } from '../components/phase11/NotificationPreferenceToggle';
import { useAuth } from '../contexts/AuthContext';
import {
  fetchNotificationDeliveryStatus,
  fetchPhase11NotificationPreferences,
  savePhase11NotificationPreferences,
} from '../services/api';
import type {
  NotificationDeliveryStatusResponse,
  NotificationPreferencesRecord,
} from '../types/phase11';

export function NotificationPreferencesPage() {
  const { session, role } = useAuth();
  const portalRole = role === 'freelancer' ? 'freelancer' : 'client';
  const accessToken = session?.access_token || '';

  const [prefs, setPrefs] = useState<NotificationPreferencesRecord | null>(null);
  const [deliveryStatus, setDeliveryStatus] = useState<NotificationDeliveryStatusResponse | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadSettings = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    try {
      const [prefRes, statusRes] = await Promise.all([
        fetchPhase11NotificationPreferences(accessToken),
        fetchNotificationDeliveryStatus(accessToken),
      ]);
      setPrefs(prefRes.preferences);
      setDeliveryStatus(statusRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notification preferences.');
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async () => {
    if (!accessToken || !prefs) return;
    setSaving(true);
    setNotice('');
    setError('');
    try {
      const res = await savePhase11NotificationPreferences(accessToken, prefs);
      setPrefs(res.preferences);
      setNotice('Notification preferences saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <PortalLayout
      portalRole={portalRole}
      title="Notification Preferences"
      subtitle="Control in-app, email, WhatsApp, and category-specific notification consent"
      action={
        <Link
          to="/app/notifications"
          className="rounded-xl border border-[#242424] bg-[#151515] px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-[#B85CFF]"
        >
          Back to Notifications
        </Link>
      }
    >
      <div className="space-y-5">
        <DeliveryStatusIndicator status={deliveryStatus} />

        {notice && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
            {notice}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {loading || !prefs ? (
          <div className="rounded-2xl border border-[#242424] bg-[#101010] p-8 text-center text-xs text-zinc-400">
            Loading preferences…
          </div>
        ) : (
          <div className="space-y-3 rounded-2xl border border-[#242424] bg-[#101010] p-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Channels
            </h3>
            <NotificationPreferenceToggle
              label="In-App Notifications"
              description="Always receive real-time notifications inside TwinBridge AI"
              checked={prefs.in_app_enabled}
              onChange={(v) => setPrefs({ ...prefs, in_app_enabled: v })}
            />
            <NotificationPreferenceToggle
              label="Email Notifications (Resend)"
              description="Send important updates via email when Resend is configured"
              checked={prefs.email_enabled}
              onChange={(v) => setPrefs({ ...prefs, email_enabled: v })}
            />
            <NotificationPreferenceToggle
              label="WhatsApp Notifications (Consent-Based)"
              description="Receive approved WhatsApp templates when Meta Cloud API is configured"
              checked={prefs.whatsapp_enabled}
              onChange={(v) => setPrefs({ ...prefs, whatsapp_enabled: v })}
            />

            <h3 className="pt-3 text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Categories
            </h3>
            <NotificationPreferenceToggle
              label="Project Updates & Milestones"
              description="Status changes, invitations, and milestone completions"
              checked={prefs.notify_project_updates}
              onChange={(v) => setPrefs({ ...prefs, notify_project_updates: v })}
            />
            <NotificationPreferenceToggle
              label="New Messages"
              description="Human-to-human project messages and attachments"
              checked={prefs.notify_incoming_messages}
              onChange={(v) => setPrefs({ ...prefs, notify_incoming_messages: v })}
            />
            <NotificationPreferenceToggle
              label="Approval Requests"
              description="Phase 9 proposals, approvals, rejections, and change requests"
              checked={prefs.notify_approvals}
              onChange={(v) => setPrefs({ ...prefs, notify_approvals: v })}
            />
            <NotificationPreferenceToggle
              label="AI & Discovery Updates"
              description="Client AI Twin, Freelancer AI, Dual-Agent, and Solution Discovery updates"
              checked={prefs.notify_ai_updates}
              onChange={(v) => setPrefs({ ...prefs, notify_ai_updates: v })}
            />
            <NotificationPreferenceToggle
              label="Report Availability"
              description="Notifications when PDF project reports are generated"
              checked={prefs.notify_reports}
              onChange={(v) => setPrefs({ ...prefs, notify_reports: v })}
            />

            <div className="pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="tb-hero-gradient rounded-xl px-5 py-2.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save Preferences'}
              </button>
            </div>
          </div>
        )}
      </div>
    </PortalLayout>
  );
}
