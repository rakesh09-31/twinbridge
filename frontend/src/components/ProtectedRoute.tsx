import { Bot, Loader2 } from 'lucide-react';
import { Navigate, useLocation } from 'react-router-dom';
import { getDashboardPathForRole, useAuth } from '../contexts/AuthContext';
import type { UserRole } from '../types/auth';

interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRoles?: UserRole[];
}

export function ProtectedRoute({ children, allowedRoles }: ProtectedRouteProps) {
  const { user, role, loading, sessionExpired } = useAuth();
  const location = useLocation();

  if (loading) {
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

  if (allowedRoles && allowedRoles.length > 0 && (!role || !allowedRoles.includes(role))) {
    const fallbackPath = getDashboardPathForRole(role);
    if (fallbackPath !== location.pathname) {
      return <Navigate to={fallbackPath} replace />;
    }
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}
