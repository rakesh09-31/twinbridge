import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { FreelancerWorkspacePanel } from '../components/workspace/FreelancerWorkspacePanel';
import { useAuth } from '../contexts/AuthContext';
import { fetchConnectedFreelancers } from '../services/api';
import type { ConnectedFreelancerItem } from '../types/clientWorkspace';

export function ClientChatWorkspacePage() {
  const { username = '' } = useParams<{ username: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { session } = useAuth();
  const accessToken = session?.access_token || '';
  const requestedProjectId = searchParams.get('projectId') || '';

  const [freelancer, setFreelancer] = useState<ConnectedFreelancerItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadWorkspace = useCallback(async () => {
    if (!accessToken || !username) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetchConnectedFreelancers(accessToken);
      const matches = (res.connections || []).filter(
        (c) => c.username.toLowerCase() === username.toLowerCase(),
      );
      const picked =
        (requestedProjectId
          ? matches.find((c) => c.project_id === requestedProjectId)
          : undefined) ||
        matches[0] ||
        null;
      setFreelancer(picked);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load freelancer workspace.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, requestedProjectId, username]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] w-full flex-col overflow-x-hidden overflow-y-hidden bg-slate-50 dark:bg-[#050505]">
      {loading ? (
        <div className="flex flex-1 items-center justify-center text-xs text-slate-500 dark:text-zinc-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#B85CFF]" /> Opening collaboration workspace…
        </div>
      ) : error ? (
        <div className="m-6 rounded-2xl border border-rose-500/40 bg-rose-950/30 p-4 text-xs text-rose-200">
          {error}
        </div>
      ) : !freelancer ? (
        <div className="m-auto max-w-md rounded-3xl border border-slate-200 bg-white p-6 text-center dark:border-[#242424] dark:bg-[#101010]">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Connect on a project first
          </h2>
          <p className="mt-2 text-xs text-slate-500 dark:text-zinc-400">
            @{username} is not yet an accepted member on one of your projects. Invite them from their profile page to unlock Human Chat and Freelancer AI.
          </p>
          <Link
            to={`/app/freelancers/${encodeURIComponent(username)}`}
            className="tb-hero-gradient mt-4 inline-block rounded-full px-5 py-2 text-xs font-semibold text-white"
          >
            Return to @{username}&apos;s Profile
          </Link>
        </div>
      ) : (
        <div className="mx-auto flex min-h-0 w-full max-w-[1040px] flex-1 flex-col overflow-hidden sm:px-4 sm:py-3">
          <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden sm:rounded-2xl sm:border sm:border-slate-200 sm:shadow-sm dark:sm:border-[#242424]">
            <FreelancerWorkspacePanel
              freelancer={freelancer}
              onBackMobile={() => navigate('/client/chats')}
            />
          </div>
        </div>
      )}
    </div>
  );
}
