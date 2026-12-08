import { AlertTriangle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function SupabaseConfigNotice() {
  const { isConfigured, configError } = useAuth();

  if (isConfigured) {
    return null;
  }

  return (
    <div
      role="alert"
      className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="space-y-1.5">
          <p className="font-semibold">Supabase Configuration Required</p>
          <p className="text-xs leading-relaxed opacity-90">{configError}</p>
          <p className="text-xs leading-relaxed opacity-90">
            Add <code className="rounded bg-amber-100 px-1 py-0.5 dark:bg-amber-900/60">VITE_SUPABASE_URL</code> and{' '}
            <code className="rounded bg-amber-100 px-1 py-0.5 dark:bg-amber-900/60">VITE_SUPABASE_PUBLISHABLE_KEY</code> to{' '}
            <code className="rounded bg-amber-100 px-1 py-0.5 dark:bg-amber-900/60">frontend/.env</code>, and matching{' '}
            <code className="rounded bg-amber-100 px-1 py-0.5 dark:bg-amber-900/60">SUPABASE_URL</code> /{' '}
            <code className="rounded bg-amber-100 px-1 py-0.5 dark:bg-amber-900/60">SUPABASE_PUBLISHABLE_KEY</code> to{' '}
            <code className="rounded bg-amber-100 px-1 py-0.5 dark:bg-amber-900/60">backend/.env</code>.
          </p>
        </div>
      </div>
    </div>
  );
}
