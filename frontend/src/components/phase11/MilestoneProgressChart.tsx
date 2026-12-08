import type { ProjectProgressMetrics } from '../../types/phase11';

interface MilestoneProgressChartProps {
  progress: ProjectProgressMetrics;
}

export function MilestoneProgressChart({ progress }: MilestoneProgressChartProps) {
  const msPct = progress.milestone_completion_pct ?? 0;
  const reqPct = progress.requirement_approval_pct ?? 0;

  return (
    <div className="rounded-2xl border border-[#242424] bg-[#101010] p-5 space-y-4">
      <h3 className="text-sm font-semibold text-white">Progress & Approval Breakdown</h3>

      <div>
        <div className="flex justify-between text-xs text-zinc-300">
          <span>Milestone Completion</span>
          <span>
            {progress.total_milestones > 0
              ? `${progress.completed_milestones}/${progress.total_milestones} (${msPct}%)`
              : 'No milestones recorded'}
          </span>
        </div>
        <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-[#151515]">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#B85CFF] to-[#00C8F5]"
            style={{ width: `${msPct}%` }}
          />
        </div>
      </div>

      <div>
        <div className="flex justify-between text-xs text-zinc-300">
          <span>Requirement Approval Rate</span>
          <span>
            {progress.total_requirements > 0
              ? `${progress.approved_requirements}/${progress.total_requirements} (${reqPct}%)`
              : 'No requirements recorded'}
          </span>
        </div>
        <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-[#151515]">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#EC45F5] to-[#B85CFF]"
            style={{ width: `${reqPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
