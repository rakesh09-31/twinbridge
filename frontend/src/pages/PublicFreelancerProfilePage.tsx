import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, ExternalLink, Layers, Loader2, MapPin, MessageSquare, Sparkles, UserPlus } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import {
  fetchProjects,
  fetchPublicFreelancerProfile,
  inviteFreelancerByUsername,
} from '../services/api';
import type { Project, PublicFreelancerDetailResponse } from '../types/portal';

export function PublicFreelancerProfilePage() {
  const { username = '' } = useParams<{ username: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { session, role } = useAuth();
  const portalRole = role === 'freelancer' ? 'freelancer' : 'client';

  const [data, setData] = useState<PublicFreelancerDetailResponse | null>(null);
  const [clientProjects, setClientProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [showInviteBox, setShowInviteBox] = useState(searchParams.get('action') === 'invite');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadProfile = useCallback(async () => {
    if (!session?.access_token || !username) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPublicFreelancerProfile(session.access_token, username);
      setData(res);
      if (role === 'client') {
        const projs = await fetchProjects(session.access_token).catch(() => []);
        setClientProjects(projs);
        if (projs.length > 0) setSelectedProjectId(projs[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load freelancer profile.');
    } finally {
      setLoading(false);
    }
  }, [role, session?.access_token, username]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!session?.access_token || !selectedProjectId || !data?.profile.username) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await inviteFreelancerByUsername(session.access_token, selectedProjectId, data.profile.username);
      setFeedback(
        `Collaboration invitation sent to @${data.profile.username}. Once accepted, you can message directly in Project Chat.`,
      );
      setShowInviteBox(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send invitation.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenChat = () => {
    if (!profile?.username) return;
    const qs = selectedProjectId ? `?projectId=${encodeURIComponent(selectedProjectId)}` : '';
    navigate(`/client/workspace/${encodeURIComponent(profile.username)}${qs}`);
  };

  const profile = data?.profile;
  const initials =
    (profile?.full_name || profile?.username || 'F')
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'FR';

  return (
    <PortalLayout
      portalRole={portalRole}
      action={
        <Link
          to="/app/explore?tab=freelancers"
          className="inline-flex items-center gap-1.5 rounded-full border border-[#242424] bg-[#151515] px-3.5 py-1.5 text-xs font-semibold text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Explore
        </Link>
      }
    >
      {loading ? (
        <div className="flex items-center justify-center py-14 text-xs text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Loading profile...
        </div>
      ) : error && !profile ? (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-950/30 p-6 text-center text-xs text-rose-200">
          {error}
        </div>
      ) : profile ? (
        <div className="space-y-5">
          {/* Instagram Creator Profile Header */}
          <section className="overflow-hidden rounded-3xl border border-[#242424] bg-[#101010]">
            <div className="tb-hero-gradient h-24" />
            <div className="px-6 pb-6">
              <div className="-mt-10 flex flex-wrap items-end justify-between gap-4">
                <div className="flex items-end gap-4">
                  <div className="tb-story-ring rounded-full p-[3px]">
                    <div className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-[#101010] bg-[#151515] text-xl font-bold text-white">
                      {initials}
                    </div>
                  </div>
                  <div className="pb-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-lg font-bold text-white">{profile.full_name || `@${profile.username}`}</h1>
                      <span className="rounded-full bg-[#00C8F5]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase text-[#00C8F5]">
                        Freelancer
                      </span>
                    </div>
                    <p className="font-mono text-xs text-[#A5A5A5]">@{profile.username}</p>
                  </div>
                </div>

                <div className="flex gap-5 text-center">
                  <div>
                    <p className="text-base font-bold text-white">{data?.portfolio.length ?? 0}</p>
                    <p className="text-[11px] text-[#A5A5A5]">Portfolio</p>
                  </div>
                  <div>
                    <p className="text-base font-bold text-white">{data?.structured_skills.length ?? profile.skills.length}</p>
                    <p className="text-[11px] text-[#A5A5A5]">Skills</p>
                  </div>
                  <div>
                    <p className="text-base font-bold text-[#B85CFF]">{profile.profile_completion}%</p>
                    <p className="text-[11px] text-[#A5A5A5]">Complete</p>
                  </div>
                </div>
              </div>

              <div className="mt-4 space-y-2 text-xs text-[#A5A5A5]">
                {profile.primary_skill && (
                  <p className="inline-flex items-center gap-1.5 font-semibold text-[#B85CFF]">
                    <Sparkles className="h-3.5 w-3.5" /> Primary Skill: {profile.primary_skill}
                  </p>
                )}
                {profile.bio && <p className="leading-relaxed text-slate-200">{profile.bio}</p>}
                {profile.location && (
                  <p className="inline-flex items-center gap-1 text-xs text-[#00C8F5]">
                    <MapPin className="h-3.5 w-3.5" /> {profile.location}
                  </p>
                )}
              </div>

              {/* Action Buttons for Clients */}
              {role === 'client' && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <a
                    href="#portfolio-gallery"
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#242424] bg-[#151515] px-4 py-2 text-xs font-semibold text-white hover:border-[#00C8F5]"
                  >
                    <Layers className="h-3.5 w-3.5 text-[#00C8F5]" />
                    View Portfolio
                  </a>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleOpenChat}
                    className="tb-hero-gradient inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold text-white"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    Message
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowInviteBox((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#B85CFF]/50 bg-[#B85CFF]/15 px-4 py-2 text-xs font-semibold text-[#B85CFF] hover:bg-[#B85CFF]/25"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Invite to Project
                  </button>
                </div>
              )}
            </div>
          </section>

          {feedback && (
            <div className="flex items-center gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-950/30 px-4 py-3 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{feedback}</span>
            </div>
          )}

          {error && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
              {error}
            </div>
          )}

          {/* Invite to Project Box */}
          {role === 'client' && showInviteBox && (
            <form onSubmit={(e) => void handleInvite(e)} className="space-y-3 rounded-2xl border border-[#B85CFF]/50 bg-[#101010] p-4">
              <h2 className="text-sm font-bold text-white">Invite @{profile.username} to collaborate</h2>
              {clientProjects.length === 0 ? (
                <p className="text-xs text-[#A5A5A5]">
                  Create a project first in{' '}
                  <Link to="/app/create" className="text-[#B85CFF] underline">
                    Create
                  </Link>{' '}
                  to send an invitation.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <select
                    value={selectedProjectId}
                    onChange={(e) => setSelectedProjectId(e.target.value)}
                    className="min-w-[200px] flex-1 rounded-full border border-[#242424] bg-[#151515] px-3.5 py-2 text-xs text-white"
                  >
                    {clientProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.project_title}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-full bg-[#EC45F5] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                  >
                    {busy ? 'Sending...' : 'Send Invitation'}
                  </button>
                </div>
              )}
            </form>
          )}

          {/* Skills */}
          <section className="rounded-2xl border border-[#242424] bg-[#101010] p-5">
            <h2 className="text-sm font-bold text-white">Skills & Expertise</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {(data?.structured_skills ?? []).map((sk) => (
                <span
                  key={sk.id}
                  className="rounded-full border border-[#B85CFF]/40 bg-[#B85CFF]/15 px-3 py-1 text-xs font-semibold text-[#B85CFF]"
                >
                  {sk.skill_name} • {sk.proficiency_level}
                </span>
              ))}
              {profile.skills.map((sk) => (
                <span
                  key={sk}
                  className="rounded-full border border-[#242424] bg-[#151515] px-3 py-1 text-xs text-[#A5A5A5]"
                >
                  {sk}
                </span>
              ))}
              {!(data?.structured_skills.length) && !profile.skills.length && (
                <p className="text-xs text-[#A5A5A5]">No public skills listed yet.</p>
              )}
            </div>
          </section>

          {/* Public Portfolio Grid */}
          <section id="portfolio-gallery" className="space-y-3">
            <h2 className="flex items-center gap-2 px-1 text-sm font-bold text-white">
              <Layers className="h-4 w-4 text-[#EC45F5]" />
              Public Portfolio ({data?.portfolio.length ?? 0})
            </h2>

            {!data?.portfolio.length ? (
              <div className="rounded-2xl border border-dashed border-[#242424] bg-[#101010] p-6 text-center text-xs text-[#A5A5A5]">
                No public portfolio entries yet.
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {data.portfolio.map((item) => (
                  <article key={item.id} className="rounded-2xl border border-[#242424] bg-[#101010] p-4">
                    <span className="rounded-full bg-[#EC45F5]/15 px-2 py-0.5 text-[10px] font-semibold text-[#EC45F5]">
                      {item.category}
                    </span>
                    <h3 className="mt-2 text-sm font-bold text-white">{item.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#A5A5A5]">{item.description}</p>
                    {item.skills_used.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1">
                        {item.skills_used.map((s) => (
                          <span key={s} className="rounded-full bg-[#151515] px-2 py-0.5 text-[10px] text-[#A5A5A5]">
                            {s}
                          </span>
                        ))}
                      </div>
                    )}
                    {item.project_url && (
                      <a
                        href={item.project_url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#00C8F5] hover:underline"
                      >
                        View Work <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}
    </PortalLayout>
  );
}
