import { Bot, Loader2 } from 'lucide-react';
import { Navigate, useLocation } from 'react-router-dom';
import { getDashboardPathForRole, useAuth } from '../contexts/AuthContext';
import type { UserRole } from '../types/auth';

interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRoles?: UserRole[];
}

export function ProtectedRoute({ children, allowedRoles }: ProtectedRouteProps) {
  const { user, role, loading, profileLoading, profileError, sessionExpired, refreshProfile, signOut } = useAuth();
  const location = useLocation();

  if (loading || (user && profileLoading && !role)) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center px-4">
        <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-6 py-4 shadow-sm dark:border-[#242424] dark:bg-[#101010]">
          <div className="tb-hero-gradient flex h-8 w-8 items-center justify-center rounded-full text-white">
            <Bot className="h-4 w-4" />
          </div>
          <Loader2 className="h-4 w-4 animate-spin text-[#B85CFF]" />
          <span className="text-sm font-medium text-slate-900 dark:text-white">
            Restoring your session...
          </span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname, sessionExpired }} />;
  }

  if (!role) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center px-4">
        <div className="max-w-md space-y-3 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-[#242424] dark:bg-[#101010]">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Profile Not Found</h2>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            {profileError ||
              'Your session is active, but your TwinBridge profile or account role could not be retrieved.'}
          </p>
          <div className="flex justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => void refreshProfile()}
              className="rounded-xl bg-[#0F294A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163864]"
            >
              Retry Profile Load
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(role)) {
    const fallbackPath = getDashboardPathForRole(role);
    if (fallbackPath !== location.pathname) {
      return <Navigate to={fallbackPath} replace />;
    }
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}
