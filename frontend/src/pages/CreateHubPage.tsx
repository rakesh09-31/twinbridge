import { useEffect, useState, type FormEvent } from 'react';
import { Briefcase, FolderPlus, Layers, Loader2, Sparkles, UserPlus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import {
  createFreelancerPortfolioItem,
  createProject,
  fetchProjects,
  inviteFreelancerByUsername,
} from '../services/api';
import type { Project } from '../types/portal';
import { PROJECT_CATEGORIES } from '../utils/validation';

type CreateMode = 'project' | 'portfolio' | 'social_post' | 'collaboration';

export function CreateHubPage() {
  const { session, role } = useAuth();
  const portalRole = role === 'freelancer' ? 'freelancer' : 'client';
  const navigate = useNavigate();

  const [mode, setMode] = useState<CreateMode>(portalRole === 'client' ? 'project' : 'portfolio');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Project form (Client)
  const [projTitle, setProjTitle] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projCat, setProjCat] = useState('Web Development');
  const [projBudgetMin, setProjBudgetMin] = useState('');
  const [projBudgetMax, setProjBudgetMax] = useState('');
  const [projDeadline, setProjDeadline] = useState('');

  // Portfolio form (Freelancer)
  const [portTitle, setPortTitle] = useState('');
  const [portDesc, setPortDesc] = useState('');
  const [portSkills, setPortSkills] = useState('');
  const [portUrl, setPortUrl] = useState('');

  // Collaboration Invite form (Client)
  const [projects, setProjects] = useState<Project[]>([]);
  const [collabProjectId, setCollabProjectId] = useState('');
  const [inviteUsername, setInviteUsername] = useState('');

  useEffect(() => {
    if (portalRole === 'client' && session?.access_token) {
      void fetchProjects(session.access_token)
        .then((rows) => {
          setProjects(rows);
          if (rows.length > 0) setCollabProjectId(rows[0].id);
        })
        .catch(() => {});
    }
  }, [portalRole, session?.access_token]);

  const handleCreateProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!session?.access_token) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const created = await createProject(session.access_token, {
        project_title: projTitle.trim(),
        description: projDesc.trim(),
        category: projCat,
        budget_min: projBudgetMin ? Number(projBudgetMin) : null,
        budget_max: projBudgetMax ? Number(projBudgetMax) : null,
        currency: 'USD',
        deadline: projDeadline || null,
        visibility: 'private',
      });
      setSuccess('Project created! Redirecting to project workspace...');
      navigate(`/client/projects/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create project.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePortfolio = async (e: FormEvent) => {
    e.preventDefault();
    if (!session?.access_token) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await createFreelancerPortfolioItem(session.access_token, {
        title: portTitle.trim(),
        description: portDesc.trim(),
        category: 'Showcase',
        skills_used: portSkills
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        project_url: portUrl.trim() || null,
      });
      setPortTitle('');
      setPortDesc('');
      setPortSkills('');
      setPortUrl('');
      setSuccess('Portfolio showcase published to your profile and feed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create portfolio entry.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCollaboration = async (e: FormEvent) => {
    e.preventDefault();
    if (!session?.access_token || !collabProjectId) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await inviteFreelancerByUsername(session.access_token, collabProjectId, inviteUsername.trim());
      setInviteUsername('');
      setSuccess('Collaboration invitation sent.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send collaboration request.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PortalLayout
      portalRole={portalRole}
      title="Create"
      subtitle="Launch a project, publish a portfolio showcase, or invite collaborators."
    >
      <div className="space-y-5">
        {/* Creation Mode Selector */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(
            [
              ['project', 'Create Project', FolderPlus, 'Client project brief & scope'],
              ['portfolio', 'Portfolio Entry', Layers, 'Freelancer showcase & skills'],
              ['collaboration', 'Collaboration Request', UserPlus, 'Invite collaborators by @username'],
              ['social_post', 'Social Post', Sparkles, 'Community update'],
            ] as const
          ).map(([key, label, Icon, desc]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setMode(key);
                setError(null);
                setSuccess(null);
              }}
              className={`rounded-2xl border p-4 text-left transition ${
                mode === key
                  ? 'tb-hero-gradient tb-neon-glow border-transparent text-white'
                  : 'border-slate-200 bg-white text-slate-900 hover:border-[#B85CFF]/60 dark:border-[#242424] dark:bg-[#101010] dark:text-white'
              }`}
            >
              <Icon className="h-5 w-5" />
              <p className="mt-2.5 text-sm font-bold">{label}</p>
              <p className={`mt-0.5 text-[11px] ${mode === key ? 'opacity-85' : 'text-slate-500 dark:text-slate-400'}`}>
                {desc}
              </p>
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
            {success}
          </div>
        )}

        {/* Forms */}
        <section className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]">
          {mode === 'project' &&
            (portalRole !== 'client' ? (
              <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
                <p className="font-semibold text-[#0B1F3A] dark:text-white">Client Role Required</p>
                <p>Only client accounts can create new projects. As a freelancer, you can publish Portfolio Entries or explore open projects.</p>
                <Link to="/freelancer/explore" className="inline-block font-semibold text-sky-700 hover:underline dark:text-sky-300">
                  Explore Projects →
                </Link>
              </div>
            ) : (
              <form onSubmit={(e) => void handleCreateProject(e)} className="space-y-4">
                <h2 className="text-base font-bold text-[#0B1F3A] dark:text-white">Create New Project</h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  <input
                    required
                    minLength={3}
                    value={projTitle}
                    onChange={(e) => setProjTitle(e.target.value)}
                    placeholder="Project title"
                    className="rounded-2xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <select
                    value={projCat}
                    onChange={(e) => setProjCat(e.target.value)}
                    className="rounded-2xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  >
                    {PROJECT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <textarea
                  required
                  minLength={10}
                  rows={4}
                  value={projDesc}
                  onChange={(e) => setProjDesc(e.target.value)}
                  placeholder="Describe your project goals, deliverables, and constraints..."
                  className="w-full rounded-2xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <div className="grid gap-4 sm:grid-cols-3">
                  <input
                    type="number"
                    min={0}
                    value={projBudgetMin}
                    onChange={(e) => setProjBudgetMin(e.target.value)}
                    placeholder="Min budget (USD)"
                    className="rounded-2xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <input
                    type="number"
                    min={0}
                    value={projBudgetMax}
                    onChange={(e) => setProjBudgetMax(e.target.value)}
                    placeholder="Max budget (USD)"
                    className="rounded-2xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <input
                    type="date"
                    value={projDeadline}
                    onChange={(e) => setProjDeadline(e.target.value)}
                    className="rounded-2xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <Link to="/client/projects/new" className="text-xs font-semibold text-sky-700 hover:underline dark:text-sky-300">
                    Open Full Project Wizard →
                  </Link>
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-2 rounded-full bg-[#0F294A] px-5 py-2.5 text-xs font-semibold text-white disabled:opacity-50 dark:bg-sky-500 dark:text-slate-950"
                  >
                    {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Create Project
                  </button>
                </div>
              </form>
            ))}

          {mode === 'portfolio' &&
            (portalRole !== 'freelancer' ? (
              <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
                <p className="font-semibold text-[#0B1F3A] dark:text-white">Freelancer Role Required</p>
                <p>Portfolio entries are available for freelancer accounts. As a client, you can create a Project or send a Collaboration Request.</p>
              </div>
            ) : (
              <form onSubmit={(e) => void handleCreatePortfolio(e)} className="space-y-4">
                <h2 className="text-base font-bold text-[#0B1F3A] dark:text-white">Publish Portfolio Showcase</h2>
                <input
                  required
                  minLength={2}
                  value={portTitle}
                  onChange={(e) => setPortTitle(e.target.value)}
                  placeholder="Showcase title"
                  className="w-full rounded-2xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <textarea
                  required
                  minLength={5}
                  rows={4}
                  value={portDesc}
                  onChange={(e) => setPortDesc(e.target.value)}
                  placeholder="Describe what you built, architecture, and outcomes..."
                  className="w-full rounded-2xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <input
                    value={portSkills}
                    onChange={(e) => setPortSkills(e.target.value)}
                    placeholder="Skills used (comma-separated, e.g., React, FastAPI)"
                    className="rounded-2xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <input
                    type="url"
                    value={portUrl}
                    onChange={(e) => setPortUrl(e.target.value)}
                    placeholder="External URL (optional)"
                    className="rounded-2xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <Link to="/freelancer/portfolio" className="text-xs font-semibold text-sky-700 hover:underline dark:text-sky-300">
                    Manage Media & Portfolio →
                  </Link>
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-2 rounded-full bg-[#0F294A] px-5 py-2.5 text-xs font-semibold text-white disabled:opacity-50 dark:bg-sky-500 dark:text-slate-950"
                  >
                    {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Publish Showcase
                  </button>
                </div>
              </form>
            ))}

          {mode === 'collaboration' &&
            (portalRole !== 'client' ? (
              <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
                <p className="font-semibold text-[#0B1F3A] dark:text-white">Freelancer Collaboration</p>
                <p>Accept incoming project invitations or browse public briefs in Explore.</p>
                <Link
                  to="/freelancer/work"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0F294A] px-4 py-2 text-xs font-semibold text-white"
                >
                  <Briefcase className="h-3.5 w-3.5" /> View Invitations
                </Link>
              </div>
            ) : (
              <form onSubmit={(e) => void handleCreateCollaboration(e)} className="space-y-4">
                <h2 className="text-base font-bold text-[#0B1F3A] dark:text-white">Invite Collaborator to Project</h2>
                <select
                  value={collabProjectId}
                  onChange={(e) => setCollabProjectId(e.target.value)}
                  className="w-full rounded-2xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.project_title}
                    </option>
                  ))}
                </select>
                <input
                  required
                  value={inviteUsername}
                  onChange={(e) => setInviteUsername(e.target.value)}
                  placeholder="Freelancer @username"
                  className="w-full rounded-2xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <button
                  type="submit"
                  disabled={busy || !collabProjectId}
                  className="inline-flex items-center gap-2 rounded-full bg-[#0F294A] px-5 py-2.5 text-xs font-semibold text-white disabled:opacity-50 dark:bg-sky-500 dark:text-slate-950"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Send Invitation
                </button>
              </form>
            ))}

          {mode === 'social_post' && (
            <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
              <h2 className="text-base font-bold text-[#0B1F3A] dark:text-white">Social Post Status</h2>
              <p>
                Standalone social-post persistence is not yet backed by a dedicated database table in Phases 1–8. Rather than simulating a fake post, please publish a{' '}
                <strong>{portalRole === 'client' ? 'Project Brief' : 'Portfolio Showcase'}</strong> above—it persists directly to Supabase and appears in the Home feed.
              </p>
            </div>
          )}
        </section>
      </div>
    </PortalLayout>
  );
}
