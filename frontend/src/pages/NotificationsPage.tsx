import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { NotificationCategoryTabs } from '../components/phase11/NotificationCategoryTabs';
import { NotificationList } from '../components/phase11/NotificationList';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import {
  deleteUserNotification,
  fetchUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/api';
import type { UserNotificationRecord } from '../types/phase11';

export function NotificationsPage() {
  const { session, user, role } = useAuth();
  const portalRole = role === 'freelancer' ? 'freelancer' : 'client';
  const accessToken = session?.access_token || '';

  const [items, setItems] = useState<UserNotificationRecord[]>([]);
  const [category, setCategory] = useState('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadNotifications = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetchUserNotifications(accessToken, {
        category,
        unreadOnly,
        limit: 50,
      });
      setItems(res.notifications || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, category, unreadOnly]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  // Scoped Supabase Realtime subscription for authenticated user's notifications only
  useEffect(() => {
    const sb = supabase;
    if (!sb || !user?.id || !accessToken) return;

    const channel = sb
      .channel(`user-notifications-${user.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const incoming = payload.new as UserNotificationRecord;
          setItems((prev) => {
            if (prev.some((n) => n.id === incoming.id)) return prev;
            return [incoming, ...prev];
          });
        },
      )
      .subscribe();

    return () => {
      void sb.removeChannel(channel);
    };
  }, [accessToken, user?.id]);

  const handleMarkRead = async (id: string) => {
    if (!accessToken) return;
    try {
      await markNotificationRead(accessToken, id);
      setItems((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark notification read.');
    }
  };

  const handleMarkAllRead = async () => {
    if (!accessToken) return;
    try {
      await markAllNotificationsRead(accessToken);
      setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark all notifications read.');
    }
  };

  const handleDelete = async (id: string) => {
    if (!accessToken) return;
    try {
      await deleteUserNotification(accessToken, id);
      setItems((prev) => prev.filter((n) => n.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete notification.');
    }
  };

  return (
    <PortalLayout
      portalRole={portalRole}
      wide
      title="Notification Center"
      subtitle="Real-time project, message, approval, AI, and report updates"
      action={
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleMarkAllRead()}
            className="rounded-xl border border-[#242424] bg-[#151515] px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-[#B85CFF]"
          >
            Mark All Read
          </button>
          <Link
            to="/app/settings/notifications"
            className="rounded-xl border border-[#242424] bg-[#151515] px-3 py-1.5 text-xs font-semibold text-[#00C8F5] hover:border-[#00C8F5]"
          >
            Preferences
          </Link>
        </div>
      }
    >
      <div className="space-y-4">
        <NotificationCategoryTabs
          activeCategory={category}
          onChange={setCategory}
          unreadOnly={unreadOnly}
          onToggleUnreadOnly={() => setUnreadOnly((v) => !v)}
        />

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-[#242424] bg-[#101010] p-8 text-center text-xs text-zinc-400">
            Loading notifications…
          </div>
        ) : (
          <NotificationList
            items={items}
            onMarkRead={(id) => void handleMarkRead(id)}
            onDelete={(id) => void handleDelete(id)}
          />
        )}
      </div>
    </PortalLayout>
  );
}
