import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { DiscoveryCategoryTabs } from '../components/discovery/DiscoveryCategoryTabs';
import { DiscoveryDetailPanel } from '../components/discovery/DiscoveryDetailPanel';
import { DiscoveryHistory } from '../components/discovery/DiscoveryHistory';
import { DiscoveryResultsList } from '../components/discovery/DiscoveryResultsList';
import { DiscoverySearchBar } from '../components/discovery/DiscoverySearchBar';
import { SolutionComparisonPanel } from '../components/discovery/SolutionComparisonPanel';
import { TechnologyRecommendationCard } from '../components/discovery/TechnologyRecommendationCard';
import { useAuth } from '../contexts/AuthContext';
import {
  analyzeDiscoveryReference,
  createProposalFromDiscoveryResult,
  fetchDiscoveryHealth,
  fetchDiscoveryResults,
  fetchDiscoverySessions,
  runSolutionDiscoverySearch,
  shareDiscoveryReference,
  toggleDiscoveryBookmark,
} from '../services/api';
import type {
  DiscoveryCategory,
  DiscoveryHealth,
  DiscoveryRecommendationRecord,
  DiscoveryResultRecord,
  DiscoverySessionRecord,
} from '../types/solutionDiscovery';

export function SolutionDiscoveryPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { session, profile } = useAuth();
  const accessToken = session?.access_token || '';
  const portalRole = profile?.role === 'freelancer' ? 'freelancer' : 'client';

  const [health, setHealth] = useState<DiscoveryHealth | null>(null);
  const [sessions, setSessions] = useState<DiscoverySessionRecord[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [results, setResults] = useState<DiscoveryResultRecord[]>([]);
  const [recommendations, setRecommendations] = useState<DiscoveryRecommendationRecord[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [selectedResult, setSelectedResult] = useState<DiscoveryResultRecord | null>(null);

  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [notice, setNotice] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [createdProposals, setCreatedProposals] = useState<Record<string, boolean>>({});

  const loadDiscoveryData = useCallback(
    async (sessionFilter?: string) => {
      if (!accessToken || !projectId) return;
      setLoading(true);
      setError('');
      try {
        const [healthRes, sessionsRes, resultsRes] = await Promise.all([
          fetchDiscoveryHealth(accessToken),
          fetchDiscoverySessions(accessToken, projectId),
          fetchDiscoveryResults(accessToken, projectId, {
            sessionId: sessionFilter || undefined,
          }),
        ]);
        setHealth(healthRes);
        setSessions(sessionsRes.sessions || []);
        setResults(resultsRes.results || []);
        setRecommendations(resultsRes.recommendations || []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load solution discovery data.');
      } finally {
        setLoading(false);
      }
    },
    [accessToken, projectId],
  );

  useEffect(() => {
    void loadDiscoveryData();
  }, [loadDiscoveryData]);

  const handleSearch = async (problemStatement: string, categories: DiscoveryCategory[]) => {
    if (!accessToken || !projectId) return;
    setSearching(true);
    setError('');
    setNotice('');
    try {
      const res = await runSolutionDiscoverySearch(accessToken, projectId, {
        problem_statement: problemStatement,
        categories,
        max_results_per_category: 3,
        include_ai_only_fallback: true,
      });
      setActiveSessionId(res.session.id);
      setSessions((prev) => [res.session, ...prev]);
      setResults(res.results);
      setRecommendations(res.recommendations);
      setSelectedCategory('all');
      setSelectedResult(res.results[0] || null);
      if (res.notice) setNotice(res.notice);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Discovery search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleToggleBookmark = async (item: DiscoveryResultRecord) => {
    if (!accessToken) return;
    try {
      const res = await toggleDiscoveryBookmark(accessToken, item.id);
      setResults((prev) =>
        prev.map((r) => (r.id === item.id ? { ...r, is_bookmarked: res.bookmarked } : r)),
      );
      if (selectedResult?.id === item.id) {
        setSelectedResult({ ...selectedResult, is_bookmarked: res.bookmarked });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update bookmark.');
    }
  };

  const handleShare = async (item: DiscoveryResultRecord) => {
    if (!accessToken) return;
    try {
      await shareDiscoveryReference(accessToken, item.id, 'dual_agent', `Shared from Solution Discovery`);
      setNotice(`Shared "${item.title}" with your project collaborator (requires human approval before becoming a decision).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to share reference.');
    }
  };

  const handleCreateProposal = async (item: DiscoveryResultRecord) => {
    if (!accessToken) return;
    try {
      await createProposalFromDiscoveryResult(accessToken, item.id, {
        rationale: item.why_relevant || item.snippet,
      });
      setCreatedProposals((prev) => ({ ...prev, [item.id]: true }));
      setNotice(`Created Phase 9 proposal for "${item.title}". Review it in the Approvals Center.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create proposal.');
    }
  };

  const handleAnalyze = async (item: DiscoveryResultRecord, focusQuestion: string) => {
    if (!accessToken) return;
    setAnalyzing(true);
    setError('');
    try {
      const res = await analyzeDiscoveryReference(accessToken, item.id, focusQuestion);
      const updated: DiscoveryResultRecord = {
        ...item,
        ai_analysis: {
          ...item.ai_analysis,
          deep_evaluation: res.analysis,
        },
        complexity_level: res.analysis.complexity_level,
        estimated_effort: res.analysis.estimated_effort,
        dependencies: res.analysis.dependencies,
      };
      setResults((prev) => prev.map((r) => (r.id === item.id ? updated : r)));
      setSelectedResult(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deep evaluation failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const categoryCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of results) {
      map[r.category] = (map[r.category] || 0) + 1;
    }
    return map;
  }, [results]);

  const filteredResults = useMemo(() => {
    return results.filter((r) => {
      if (selectedCategory !== 'all' && r.category !== selectedCategory) return false;
      if (bookmarkedOnly && !r.is_bookmarked) return false;
      return true;
    });
  }, [results, selectedCategory, bookmarkedOnly]);

  return (
    <PortalLayout
      portalRole={portalRole}
      title="Intelligent Solution Discovery"
      subtitle="Research websites, UI/UX patterns, tech stacks, APIs, and architectures with Qwen3:4B"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Header Status Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#242424] bg-[#101010] px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                health?.is_live_web_configured
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {health?.is_live_web_configured
                ? `Live Search: ${health.search_provider}`
                : 'AI-Only Mode (No Web Search Key)'}
            </span>
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                health?.ollama_available
                  ? 'bg-[#B85CFF]/20 text-[#B85CFF]'
                  : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              {health?.ollama_available ? `Ollama: ${health.ollama_model}` : 'Ollama Offline'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Link
              to={`/shared/dual-agent/${projectId}`}
              className="rounded-xl border border-[#242424] bg-[#151515] px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-[#B85CFF]"
            >
              Dual-Agent Engine
            </Link>
            <Link
              to="/app/approvals"
              className="rounded-xl border border-[#242424] bg-[#151515] px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-[#EC45F5]"
            >
              Approvals Center
            </Link>
          </div>
        </div>

        <DiscoverySearchBar onSearch={handleSearch} loading={searching} />

        {(notice || health?.message) && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            {notice || health?.message}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {recommendations.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">
              AI Architecture & Stack Recommendations
            </h2>
            <div className="grid gap-4 md:grid-cols-2">
              {recommendations.map((rec) => (
                <TechnologyRecommendationCard key={rec.id} recommendation={rec} />
              ))}
            </div>
          </section>
        )}

        <DiscoveryDetailPanel
          item={selectedResult}
          analyzing={analyzing}
          onAnalyze={handleAnalyze}
          onClose={() => setSelectedResult(null)}
        />

        <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
          <div className="space-y-4">
            <DiscoveryCategoryTabs
              activeCategory={selectedCategory}
              onChange={setSelectedCategory}
              counts={categoryCounts}
              bookmarkedOnly={bookmarkedOnly}
              onToggleBookmarkedOnly={() => setBookmarkedOnly((v) => !v)}
            />

            {loading ? (
              <div className="rounded-2xl border border-[#242424] bg-[#101010] p-8 text-center text-sm text-zinc-400">
                Loading discovery results…
              </div>
            ) : (
              <DiscoveryResultsList
                results={filteredResults}
                onSelect={setSelectedResult}
                onToggleBookmark={handleToggleBookmark}
                onShare={handleShare}
                onCreateProposal={handleCreateProposal}
                createdProposalResultIds={createdProposals}
              />
            )}

            <SolutionComparisonPanel results={filteredResults} />
          </div>

          <aside className="space-y-4">
            <DiscoveryHistory
              sessions={sessions}
              activeSessionId={activeSessionId}
              onSelectSession={(sid) => {
                setActiveSessionId(sid);
                void loadDiscoveryData(sid);
              }}
            />
          </aside>
        </div>
      </div>
    </PortalLayout>
  );
}
