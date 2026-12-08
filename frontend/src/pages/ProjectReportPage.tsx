import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { AIActivityTimeline } from '../components/phase11/AIActivityTimeline';
import { ApprovalHistoryPanel } from '../components/phase11/ApprovalHistoryPanel';
import { DownloadReportButton } from '../components/phase11/DownloadReportButton';
import { GenerateReportButton } from '../components/phase11/GenerateReportButton';
import { MilestoneProgressChart } from '../components/phase11/MilestoneProgressChart';
import { ProjectProgressOverview } from '../components/phase11/ProjectProgressOverview';
import { ReportTypeSelector } from '../components/phase11/ReportTypeSelector';
import { RequirementsSummary } from '../components/phase11/RequirementsSummary';
import { useAuth } from '../contexts/AuthContext';
import {
  downloadProjectReportPdf,
  fetchProjectProgress,
  fetchProjectReportOverview,
  generateProjectReport,
} from '../services/api';
import type {
  ProjectProgressMetrics,
  ProjectReportRecord,
  ReportType,
} from '../types/phase11';

export function ProjectReportPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { session, profile } = useAuth();
  const accessToken = session?.access_token || '';
  const portalRole = profile?.role === 'freelancer' ? 'freelancer' : 'client';

  const [reportType, setReportType] = useState<ReportType>('complete_project');
  const [progress, setProgress] = useState<ProjectProgressMetrics | null>(null);
  const [reportData, setReportData] = useState<Record<string, any> | null>(null);
  const [history, setHistory] = useState<ProjectReportRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string>('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    if (!accessToken || !projectId) return;
    setLoading(true);
    setError('');
    try {
      const [progRes, repRes] = await Promise.all([
        fetchProjectProgress(accessToken, projectId),
        fetchProjectReportOverview(accessToken, projectId, reportType),
      ]);
      setProgress(progRes.progress);
      setReportData(repRes.report_data);
      setHistory(repRes.history || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project reports.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, projectId, reportType]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleGenerate = async () => {
    if (!accessToken || !projectId) return;
    setGenerating(true);
    setError('');
    setNotice('');
    try {
      const res = await generateProjectReport(accessToken, projectId, reportType);
      setHistory((prev) => [res.report, ...prev]);
      setNotice(`Generated ${res.report.title || 'PDF report'} (${Math.round(res.pdf_size_bytes / 1024)} KB).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate PDF report.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownload = async (report: ProjectReportRecord) => {
    if (!accessToken) return;
    setDownloadingId(report.id);
    setError('');
    try {
      const blob = await downloadProjectReportPdf(accessToken, report.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `twinbridge-report-v${report.version}-${report.report_type}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to download PDF.');
    } finally {
      setDownloadingId('');
    }
  };

  return (
    <PortalLayout
      portalRole={portalRole}
      wide
      title="Project Reports & Progress"
      subtitle="Authorized project progress metrics, governance summaries, and ReportLab PDF exports"
      action={
        <div className="flex flex-wrap gap-2">
          <Link
            to={`/app/projects/${projectId}/discovery`}
            className="rounded-xl border border-[#242424] bg-[#151515] px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-[#00C8F5]"
          >
            Solution Discovery
          </Link>
          <GenerateReportButton loading={generating} onGenerate={handleGenerate} />
        </div>
      }
    >
      <div className="space-y-6">
        <ReportTypeSelector value={reportType} onChange={setReportType} />

        {notice && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
            {notice}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-[#242424] bg-[#101010] p-8 text-center text-xs text-zinc-400">
            Loading project progress and report preview…
          </div>
        ) : (
          <>
            {progress && <ProjectProgressOverview progress={progress} />}
            {progress && <MilestoneProgressChart progress={progress} />}

            {reportData && (
              <div className="grid gap-4 md:grid-cols-2">
                <RequirementsSummary requirements={reportData.requirements || {}} />
                <ApprovalHistoryPanel governance={reportData.approval_governance || {}} />
              </div>
            )}

            {reportData && <AIActivityTimeline aiActivity={reportData.ai_activity || {}} />}

            <div className="rounded-2xl border border-[#242424] bg-[#101010] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-white">Generated PDF Reports</h3>
              {history.length === 0 ? (
                <p className="text-xs text-zinc-400">
                  No PDF reports generated yet. Click "Generate PDF Report" above to create one.
                </p>
              ) : (
                <div className="space-y-2">
                  {history.map((rep) => (
                    <div
                      key={rep.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#242424] bg-[#151515] px-4 py-3"
                    >
                      <div>
                        <p className="text-xs font-semibold text-white">
                          {rep.title || `${rep.report_type} v${rep.version}`}
                        </p>
                        <p className="text-[11px] text-zinc-400">
                          {rep.created_at ? new Date(rep.created_at).toLocaleString() : ''} • Status:{' '}
                          {rep.status}
                        </p>
                      </div>
                      <DownloadReportButton
                        loading={downloadingId === rep.id}
                        onDownload={() => void handleDownload(rep)}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </PortalLayout>
  );
}

export const ReportsDashboardPage = ProjectReportPage;
