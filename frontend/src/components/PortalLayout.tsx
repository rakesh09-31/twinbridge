import type { ReactNode } from 'react';
import { Bot, Briefcase, Compass, FolderKanban, Home, UserCircle2 } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import type { UserRole } from '../types/auth';

interface PortalLayoutProps {
  portalRole: UserRole;
  title?: string;
  subtitle?: string;
  action?: ReactNode;
  rightRail?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  fullScreenChat?: boolean;
}

export function PortalLayout({
  portalRole,
  title,
  subtitle,
  action,
  children,
  wide = false,
  fullScreenChat = false,
}: PortalLayoutProps) {
  const isClient = portalRole === 'client';

  const bottomNav: Array<{
    label: string;
    to: string;
    icon: typeof Home;
    end?: boolean;
    isCenter?: boolean;
  }> = isClient
    ? [
        { label: 'Home', to: '/client/dashboard', icon: Home, end: true },
        { label: 'Explore', to: '/app/explore?tab=freelancers', icon: Compass },
        { label: 'AI Client', to: '/client/ai-twin', icon: Bot, isCenter: true },
        { label: 'Projects', to: '/client/projects', icon: FolderKanban },
        { label: 'Profile', to: '/client/profile', icon: UserCircle2 },
      ]
    : [
        { label: 'Home', to: '/freelancer/dashboard', icon: Home, end: true },
        { label: 'Explore', to: '/app/explore', icon: Compass },
        { label: 'Freelancer AI', to: '/freelancer/ai-assistant', icon: Bot, isCenter: true },
        { label: 'My Projects', to: '/freelancer/work', icon: Briefcase },
        { label: 'Profile', to: '/freelancer/profile', icon: UserCircle2 },
      ];

  return (
    <div
      className={
        fullScreenChat
          ? 'flex h-[calc(100dvh-3.5rem)] w-full flex-col overflow-hidden bg-slate-50 pb-16 dark:bg-[#050505]'
          : 'min-h-[calc(100vh-3.5rem)] bg-slate-50 pb-24 dark:bg-[#050505]'
      }
    >
      <main
        className={
          fullScreenChat
            ? 'flex min-h-0 w-full flex-1 flex-col overflow-hidden'
            : `mx-auto w-full px-4 pt-5 ${wide ? 'max-w-[960px]' : 'max-w-[660px]'} space-y-5`
        }
      >
        {!fullScreenChat && (title || action) && (
          <header className="flex flex-wrap items-center justify-between gap-3 px-1">
            <div className="min-w-0">
              {title && (
                <h1 className="truncate text-lg font-bold tracking-tight text-slate-900 sm:text-xl dark:text-white">
                  {title}
                </h1>
              )}
              {subtitle && (
                <p className="mt-0.5 text-xs text-slate-500 dark:text-[#A5A5A5]">{subtitle}</p>
              )}
            </div>
            {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
          </header>
        )}

        {children}
      </main>

      {/* Fixed Bottom Navigation Bar (Desktop & Mobile) */}
      <nav
        aria-label="Primary bottom navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur dark:border-[#242424] dark:bg-[#0A0A0A]/95"
      >
        <div className="mx-auto flex h-16 max-w-[660px] items-center justify-around px-2">
          {bottomNav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `group flex flex-col items-center justify-center gap-1 rounded-2xl px-3.5 py-1.5 text-[11px] font-medium transition ${
                    isActive
                      ? 'text-[#B85CFF] dark:text-[#B85CFF]'
                      : 'text-slate-500 hover:text-slate-900 dark:text-[#A5A5A5] dark:hover:text-white'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <div
                      className={`flex h-7 w-7 items-center justify-center rounded-xl transition ${
                        item.isCenter
                          ? 'tb-hero-gradient text-white shadow-sm shadow-purple-500/30'
                          : isActive
                            ? 'tb-neon-glow bg-[#B85CFF]/15 text-[#B85CFF]'
                            : ''
                      }`}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className={isActive ? 'font-bold' : ''}>{item.label}</span>
                  </>
                )}
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
