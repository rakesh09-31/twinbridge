import type { DiscoveryResultRecord } from '../../types/solutionDiscovery';

interface SolutionComparisonPanelProps {
  results: DiscoveryResultRecord[];
}

export function SolutionComparisonPanel({ results }: SolutionComparisonPanelProps) {
  const top = results.slice(0, 4);
  if (top.length < 2) return null;

  return (
    <div className="rounded-2xl border border-[#242424] bg-[#101010] p-5">
      <h3 className="text-sm font-semibold text-white">Solution Comparison Matrix</h3>
      <p className="mt-1 text-xs text-zinc-400">
        Side-by-side comparison of top discovered options, complexity, and dependencies.
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[#242424] text-zinc-400">
              <th className="py-2 pr-4">Solution</th>
              <th className="py-2 pr-4">Verification</th>
              <th className="py-2 pr-4">Complexity</th>
              <th className="py-2 pr-4">Effort</th>
              <th className="py-2">Key Dependencies</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#242424] text-zinc-200">
            {top.map((item) => (
              <tr key={item.id}>
                <td className="py-2.5 pr-4 font-medium text-white">{item.title}</td>
                <td className="py-2.5 pr-4">
                  <span className={item.is_live_web_verified ? 'text-emerald-300' : 'text-amber-300'}>
                    {item.is_live_web_verified ? 'Live Web' : 'AI-Only'}
                  </span>
                </td>
                <td className="py-2.5 pr-4 capitalize">{item.complexity_level}</td>
                <td className="py-2.5 pr-4">{item.estimated_effort || 'TBD'}</td>
                <td className="py-2.5 text-zinc-400">
                  {item.dependencies.length ? item.dependencies.join(', ') : 'None listed'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
