import { useEffect, useState } from 'react';
import { ArrowRight, ArrowRightLeft, Bot, Cpu, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import { exploreFreelancerProjects, fetchAiModelHealth, fetchProjects } from '../services/api';
import type { AiModelHealthResponse } from '../types/aiTwin';
import type { ExploreProjectItem, Project } from '../types/portal';

export function AiChatHubPage() {
  const { session, role } = useAuth();
  const portalRole = role === 'freelancer' ? 'freelancer' : 'client';

  const [health, setHealth] = useState<AiModelHealthResponse | null>(null);
  const [projects, setProjects] = useState<Array<Project | ExploreProjectItem>>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');

  useEffect(() => {
    void fetchAiModelHealth().then(setHealth).catch(() => {});
    if (!session?.access_token) return;
    if (portalRole === 'client') {
      void fetchProjects(session.access_token)
        .then((rows) => {
          setProjects(rows);
          if (rows.length > 0) setSelectedProjectId(rows[0].id);
        })
        .catch(() => {});
    } else {
      void exploreFreelancerProjects(session.access_token, { myWorkOnly: true })
        .then((rows) => {
          const accepted = rows.filter((r) => r.invitation_status === 'accepted');
          setProjects(accepted);
          if (accepted.length > 0) setSelectedProjectId(accepted[0].id);
        })
        .catch(() => {});
    }
  }, [portalRole, session?.access_token]);

  return (
    <PortalLayout
      portalRole={portalRole}
      title="AI Chat Studio"
      subtitle="Launch your role-specific AI assistant or coordinate through the Dual-Agent Communication Engine."
    >
      <div className="space-y-5">
        {/* Model Health Banner */}
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          <div className="flex items-center gap-2.5">
            <Bot className="h-5 w-5 text-[#B85CFF]" />
            <span className="text-xs font-bold text-slate-900 dark:text-white">AI Assistant Status</span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                health?.model_available ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {health?.model_available ? 'AI Available' : 'AI Temporarily Unavailable'}
            </span>
          </div>
          {health?.error_message && <p className="text-xs text-amber-700 dark:text-amber-300">{health.error_message}</p>}
        </section>

        <div className="grid gap-5 md:grid-cols-2">
          {/* Role-specific AI Assistant */}
          {portalRole === 'client' ? (
            <article className="flex flex-col justify-between rounded-3xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
              <div>
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                  <ShieldCheck className="h-6 w-6" />
                </div>
                <h2 className="mt-4 text-lg font-bold text-[#0B1F3A] dark:text-white">Client AI Twin</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  Manage confirmed project facts, review design suggestions, detect missing requirements, and approve proposals privately.
                </p>
              </div>
              <Link
                to="/client/ai-twin"
                className="tb-hero-gradient mt-5 inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-white transition hover:opacity-90"
              >
                Open Client AI Twin <ArrowRight className="h-4 w-4" />
              </Link>
            </article>
          ) : (
            <article className="flex flex-col justify-between rounded-3xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
              <div>
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                  <Cpu className="h-6 w-6" />
                </div>
                <h2 className="mt-4 text-lg font-bold text-[#0B1F3A] dark:text-white">Freelancer AI Assistant</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  Run 14-point project analyses, generate editable 7-phase technical plans, and draft client clarification questions.
                </p>
              </div>
              <Link
                to="/freelancer/ai-assistant"
                className="tb-hero-gradient mt-5 inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-white transition hover:opacity-90"
              >
                Open Freelancer AI Assistant <ArrowRight className="h-4 w-4" />
              </Link>
            </article>
          )}

          {/* Dual-Agent Communication Engine */}
          <article className="flex flex-col justify-between rounded-3xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                <ArrowRightLeft className="h-6 w-6" />
              </div>
              <h2 className="mt-4 text-lg font-bold text-[#0B1F3A] dark:text-white">
                Dual-Agent Communication Engine
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Coordinate between Client AI Twin and Freelancer AI Assistant on an authorized project with conflict detection and human approval gates.
              </p>

              <div className="mt-4">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Select Authorized Project
                </label>
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="mt-1 w-full rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  {projects.length === 0 ? (
                    <option value="">No authorized projects yet</option>
                  ) : (
                    projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.project_title}
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            {selectedProjectId ? (
              <Link
                to={`/shared/dual-agent/${selectedProjectId}`}
                className="mt-5 inline-flex items-center justify-center gap-2 rounded-full border border-[#0F294A] px-5 py-2.5 text-xs font-semibold text-[#0F294A] transition hover:bg-slate-50 dark:border-sky-400 dark:text-sky-300 dark:hover:bg-slate-800"
              >
                Open Dual-Agent Engine <ArrowRight className="h-4 w-4" />
              </Link>
            ) : (
              <span className="mt-5 text-center text-xs text-slate-400">
                Create or accept a project first to start Dual-Agent coordination.
              </span>
            )}
          </article>
        </div>
      </div>
    </PortalLayout>
  );
}
