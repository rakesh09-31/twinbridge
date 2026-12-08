import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertCircle, CheckCircle2, Database, RefreshCw } from 'lucide-react';
import { verifyFrontendSupabaseConnection, type FrontendSupabaseCheck } from '../lib/supabase';
import { fetchSupabaseHealth } from '../services/api';
import type { SupabaseHealthResponse } from '../types/health';

type CheckState = 'loading' | 'connected' | 'error';

export function SupabaseStatusCard() {
  const [state, setState] = useState<CheckState>('loading');
  const [frontendCheck, setFrontendCheck] = useState<FrontendSupabaseCheck | null>(null);
  const [backendCheck, setBackendCheck] = useState<SupabaseHealthResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const checkConnections = useCallback(async () => {
    setState('loading');
    setErrorMessage(null);

    try {
      const [feResult, beResult] = await Promise.all([
        verifyFrontendSupabaseConnection(),
        fetchSupabaseHealth(),
      ]);
      setFrontendCheck(feResult);
      setBackendCheck(beResult);

      if (feResult.initialized && feResult.reachable && beResult.connected) {
        setState('connected');
      } else {
        setErrorMessage(
          !feResult.reachable ? feResult.message : beResult.message,
        );
        setState('error');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to check Supabase status.');
      setState('error');
    }
  }, []);

  useEffect(() => {
    void checkConnections();
  }, [checkConnections]);

  return (
    <section
      aria-label="Supabase Connection Status"
      className="rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300">
            <Database className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
              Supabase Project Connection
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Verifies both Frontend JS SDK & FastAPI <code className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">/api/health/supabase</code>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {state === 'connected' && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Connected
            </span>
          )}
          {state === 'loading' && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-3 py-1 text-xs font-semibold text-blue-700 dark:bg-sky-950/60 dark:text-sky-300">
              <Activity className="h-3.5 w-3.5 animate-pulse" />
              Checking...
            </span>
          )}
          {state === 'error' && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
              <AlertCircle className="h-3.5 w-3.5" />
              Attention Needed
            </span>
          )}

          <button
            type="button"
            onClick={() => void checkConnections()}
            disabled={state === 'loading'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F294A] transition hover:bg-sky-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200 dark:hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${state === 'loading' ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {state !== 'loading' && (
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Frontend SDK</p>
            <p className="mt-1 text-sm font-semibold text-[#0B1F3A] dark:text-white">
              {frontendCheck?.initialized && frontendCheck?.reachable ? 'Initialized & Reachable' : 'Not Connected'}
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Backend Probe</p>
            <p className="mt-1 text-sm font-semibold text-[#0B1F3A] dark:text-white">
              {backendCheck?.connected ? 'Connected' : backendCheck?.status || 'Unavailable'}
              {backendCheck?.latency_ms != null ? ` (${backendCheck.latency_ms} ms)` : ''}
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Project Host</p>
            <p className="mt-1 truncate text-sm font-semibold text-[#0B1F3A] dark:text-white">
              {backendCheck?.project_host || 'Unconfigured'}
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Auth Service</p>
            <p className="mt-1 text-sm font-semibold text-violet-700 dark:text-violet-300">
              {backendCheck?.auth_service
                ? `${backendCheck.auth_service} ${backendCheck.auth_version || ''}`.trim()
                : 'N/A'}
            </p>
          </div>
        </div>
      )}

      {state === 'error' && errorMessage && (
        <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          <p className="font-semibold">Supabase connection check reported an issue</p>
          <p className="mt-1 text-xs leading-relaxed opacity-90">{errorMessage}</p>
        </div>
      )}
    </section>
  );
}
