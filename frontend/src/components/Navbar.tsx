import { useEffect, useState } from 'react';
import { Bell, Bot, LogIn, LogOut, MessageSquare, Moon, Settings, ShieldCheck, Sun, UserPlus } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getDashboardPathForRole, useAuth } from '../contexts/AuthContext';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { fetchUnreadCounts, fetchUnreadNotificationCount } from '../services/api';
import { NotificationBadge } from './phase11/NotificationBadge';

interface NavbarProps {
  isDark: boolean;
  onToggleTheme: () => void;
}

export function Navbar({ isDark, onToggleTheme }: NavbarProps) {
  const { user, role, session, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isFullScreenWorkspace =
    location.pathname.startsWith('/client/workspace') ||
    location.pathname.startsWith('/client/messages') ||
    location.pathname.startsWith('/freelancer/messages') ||
    location.pathname.startsWith('/app/messages') ||
    location.pathname.startsWith('/client/ai-twin') ||
    location.pathname.startsWith('/freelancer/ai-assistant');
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifUnreadCount, setNotifUnreadCount] = useState(0);

  const handleLogout = async () => {
    await signOut();
    navigate('/', { replace: true });
  };

  useEffect(() => {
    const token = session?.access_token;
    if (!token) {
      setUnreadCount(0);
      setNotifUnreadCount(0);
      return;
    }
    let cancelled = false;
    const refreshCounts = () => {
      void fetchUnreadCounts(token)
        .then((res) => {
          if (!cancelled) setUnreadCount(res.total_unread);
        })
        .catch(() => {});
      void fetchUnreadNotificationCount(token)
        .then((res) => {
          if (!cancelled) setNotifUnreadCount(res.unread_count);
        })
        .catch(() => {});
    };
    refreshCounts();

    if (!isSupabaseConfigured || !supabase || !user?.id) {
      return () => {
        cancelled = true;
      };
    }

    const channel = supabase
      .channel(`navbar-badges-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` },
        () => refreshCounts(),
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        () => refreshCounts(),
      )
      .subscribe();

    return () => {
      cancelled = true;
      void supabase?.removeChannel(channel);
    };
  }, [location.pathname, session?.access_token, user?.id]);

  const messagesPath = role === 'freelancer' ? '/freelancer/messages' : '/client/messages';
  const settingsPath = role === 'freelancer' ? '/freelancer/settings' : '/client/settings';
  const aiPath = role === 'freelancer' ? '/freelancer/ai-assistant' : '/client/ai-twin';

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-[#242424] dark:bg-[#0A0A0A]/95">
      <div
        className={`mx-auto flex h-14 items-center justify-between gap-3 px-4 ${
          isFullScreenWorkspace ? 'w-full max-w-none sm:px-6' : 'max-w-[1100px]'
        }`}
      >
        {/* Left: Circular gradient logo + TwinBridge AI + Role Badge */}
        <Link to={user ? getDashboardPathForRole(role) : '/'} className="flex items-center gap-2.5">
          <div className="tb-hero-gradient flex h-8 w-8 items-center justify-center rounded-full text-white shadow-sm">
            <Bot className="h-4 w-4" />
          </div>
          <span className="whitespace-nowrap text-sm font-bold tracking-tight text-slate-900 sm:text-base dark:text-white">
            TwinBridge AI
          </span>
          {user && role && (
            <span className="rounded-full border border-[#B85CFF]/40 bg-[#B85CFF]/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#B85CFF]">
              {role}
            </span>
          )}
        </Link>

        {/* Right: Minimal icon shortcuts */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {user ? (
            <>
              <Link
                to={aiPath}
                aria-label="AI Assistant"
                title="AI Assistant"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-[#B85CFF] transition hover:border-[#B85CFF]/60 dark:border-[#242424] dark:bg-[#151515]"
              >
                <Bot className="h-4 w-4" />
              </Link>

              <Link
                to="/app/approvals"
                aria-label="Approvals & Sync"
                title="Approvals & Sync"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-[#00C8F5] transition hover:border-[#B85CFF]/60 dark:border-[#242424] dark:bg-[#151515]"
              >
                <ShieldCheck className="h-4 w-4" />
              </Link>

              <Link
                to="/app/notifications"
                aria-label="Notifications"
                title="Notifications"
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-[#B85CFF]/60 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
              >
                <Bell className="h-4 w-4" />
                <NotificationBadge count={notifUnreadCount} />
              </Link>

              <Link
                to={messagesPath}
                aria-label="Messages"
                title="Messages"
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-[#B85CFF]/60 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
              >
                <MessageSquare className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#EC45F5] px-1 text-[9px] font-bold text-white">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </Link>

              <Link
                to={settingsPath}
                aria-label="Settings"
                title="Settings"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-[#B85CFF]/60 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
              >
                <Settings className="h-4 w-4" />
              </Link>

              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-[#B85CFF]/60 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
              >
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={() => void handleLogout()}
                aria-label="Sign out"
                title="Sign out"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-rose-500 transition hover:border-rose-500/50 dark:border-[#242424] dark:bg-[#151515]"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </>
          ) : (
            <>
              <Link
                to="/login"
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:border-[#B85CFF] dark:border-[#242424] dark:bg-[#151515] dark:text-white"
              >
                <LogIn className="h-3.5 w-3.5 shrink-0" />
                Sign In
              </Link>
              <Link
                to="/register"
                className="tb-hero-gradient inline-flex items-center gap-1 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:opacity-90"
              >
                <UserPlus className="h-3.5 w-3.5 shrink-0" />
                Register
              </Link>
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-700 dark:border-[#242424] dark:bg-[#151515] dark:text-white"
              >
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
