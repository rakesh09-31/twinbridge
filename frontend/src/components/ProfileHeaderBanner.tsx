import { MapPin } from 'lucide-react';
import type { UserRole } from '../types/auth';

interface ProfileHeaderBannerProps {
  fullName: string;
  username: string;
  role: UserRole;
  bio: string;
  location: string;
  skills: string[];
  completionPct: number;
  stats: Array<{ label: string; value: number | string }>;
  primarySkill?: string;
}

export function ProfileHeaderBanner({
  fullName,
  username,
  role,
  bio,
  location,
  skills,
  completionPct,
  stats,
  primarySkill,
}: ProfileHeaderBannerProps) {
  const initials =
    fullName
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'TB';

  return (
    <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white dark:border-[#242424] dark:bg-[#101010]">
      <div className="tb-hero-gradient h-24" />
      <div className="px-6 pb-6">
        <div className="-mt-10 flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-end gap-4">
            <div className="tb-story-ring rounded-full p-[3px]">
              <div className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white bg-[#151515] text-xl font-bold text-white dark:border-[#101010]">
                {initials}
              </div>
            </div>
            <div className="pb-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">{fullName || 'TwinBridge User'}</h2>
                <span className="rounded-full bg-[#B85CFF]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#B85CFF]">
                  {role}
                </span>
              </div>
              <p className="font-mono text-xs text-slate-500 dark:text-[#A5A5A5]">@{username || 'user'}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            {stats.map((st) => (
              <div key={st.label} className="text-center">
                <p className="text-base font-bold text-[#0B1F3A] dark:text-white">{st.value}</p>
                <p className="text-[11px] text-slate-500">{st.label}</p>
              </div>
            ))}
            <div className="text-center">
              <p className="text-base font-bold text-emerald-600 dark:text-emerald-400">{completionPct}%</p>
              <p className="text-[11px] text-slate-500">Complete</p>
            </div>
          </div>
        </div>

        {(bio || location || primarySkill) && (
          <div className="mt-4 space-y-2 text-xs text-slate-600 dark:text-slate-300">
            {primarySkill && (
              <p className="font-semibold text-[#0F294A] dark:text-sky-300">Primary Skill: {primarySkill}</p>
            )}
            {bio && <p className="max-w-2xl leading-relaxed">{bio}</p>}
            {location && (
              <p className="inline-flex items-center gap-1 text-slate-500">
                <MapPin className="h-3.5 w-3.5" />
                {location}
              </p>
            )}
          </div>
        )}

        {skills.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {skills.slice(0, 8).map((s) => (
              <span
                key={s}
                className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                {s}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
