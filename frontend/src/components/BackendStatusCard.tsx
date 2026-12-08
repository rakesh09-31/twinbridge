import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertCircle, CheckCircle2, RefreshCw, Server } from 'lucide-react';
import { env } from '../config/env';
import { fetchBackendHealth } from '../services/api';
import type { HealthCheckResult } from '../types/health';

type ConnectionState = 'loading' | 'connected' | 'error';

export function BackendStatusCard() {
  const [state, setState] = useState<ConnectionState>('loading');
  const [result, setResult] = useState<HealthCheckResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const checkHealth = useCallback(async () => {
    setState('loading');
    setErrorMessage(null);
    try {
      const response = await fetchBackendHealth();
      setResult(response);
      setState('connected');
    } catch (err) {
      setResult(null);
      setErrorMessage(err instanceof Error ? err.message : 'Unknown connection error');
      setState('error');
    }
  }, []);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  return (
    <section
      aria-label="Backend Connection Status"
      className="rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-50 text-blue-700 dark:bg-slate-800 dark:text-sky-300">
            <Server className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
              FastAPI Backend Connection
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Endpoint: <code className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">{env.apiBaseUrl}/api/health</code>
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
              Disconnected
            </span>
          )}

          <button
            type="button"
            onClick={() => void checkHealth()}
            disabled={state === 'loading'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F294A] transition hover:bg-sky-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200 dark:hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${state === 'loading' ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {state === 'connected' && result && (
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Service</p>
            <p className="mt-1 text-sm font-semibold text-[#0B1F3A] dark:text-white">
              {result.data.service}
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Status & Version</p>
            <p className="mt-1 text-sm font-semibold text-[#0B1F3A] dark:text-white">
              {result.data.status.toUpperCase()} • v{result.data.version}
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Environment</p>
            <p className="mt-1 text-sm font-semibold capitalize text-[#0B1F3A] dark:text-white">
              {result.data.environment} ({result.latencyMs} ms)
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-sky-50/40 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Phase</p>
            <p className="mt-1 text-sm font-semibold text-violet-700 dark:text-violet-300">
              {result.data.phase}
            </p>
          </div>
        </div>
      )}

      {state === 'error' && errorMessage && (
        <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          <p className="font-semibold">Backend health check failed</p>
          <p className="mt-1 text-xs leading-relaxed opacity-90">{errorMessage}</p>
        </div>
      )}
    </section>
  );
}
