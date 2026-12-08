import type { ProjectProgressMetrics } from '../../types/phase11';

interface ProjectProgressOverviewProps {
  progress: ProjectProgressMetrics;
}

export function ProjectProgressOverview({ progress }: ProjectProgressOverviewProps) {
  const cards = [
    { label: 'Project Status', value: progress.overall_status, accent: 'text-[#00C8F5]' },
    {
      label: 'Milestones',
      value:
        progress.total_milestones > 0
          ? `${progress.completed_milestones}/${progress.total_milestones} (${progress.milestone_completion_pct}%)`
          : '0 recorded',
      accent: 'text-emerald-300',
    },
    {
      label: 'Approved Requirements',
      value:
        progress.total_requirements > 0
          ? `${progress.approved_requirements}/${progress.total_requirements}`
          : '0 recorded',
      accent: 'text-[#B85CFF]',
    },
    {
      label: 'Pending Approvals',
      value: String(progress.pending_approvals),
      accent: progress.pending_approvals > 0 ? 'text-amber-300' : 'text-zinc-300',
    },
    {
      label: 'Sync Health',
      value: progress.sync_health,
      accent: 'text-zinc-200',
    },
  ];

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      {cards.map((c) => (
        <div key={c.label} className="rounded-2xl border border-[#242424] bg-[#101010] p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{c.label}</p>
          <p className={`mt-1.5 text-lg font-bold capitalize ${c.accent}`}>{c.value}</p>
        </div>
      ))}
    </div>
  );
}
