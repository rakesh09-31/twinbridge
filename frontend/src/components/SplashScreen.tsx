import { Bot } from 'lucide-react';
import { LoadingDots } from './LoadingDots';

interface SplashScreenProps {
  exiting?: boolean;
}

export function SplashScreen({ exiting = false }: SplashScreenProps) {
  return (
    <div
      aria-label="TwinBridge AI startup screen"
      className={`fixed inset-0 z-50 flex min-h-[100dvh] w-full items-center justify-center overflow-hidden bg-gradient-to-b from-slate-50 via-white to-slate-100 px-6 py-10 text-slate-900 transition-opacity duration-300 dark:from-[#050505] dark:via-[#08080c] dark:to-[#050505] dark:text-white ${
        exiting ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <div className="tb-splash-glow absolute left-1/2 top-1/2 h-64 w-64 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-tr from-[#A66AFF]/20 via-[#D65CF5]/15 to-[#00C8F5]/20 blur-3xl sm:h-80 sm:w-80 dark:from-[#A66AFF]/25 dark:via-[#D65CF5]/18 dark:to-[#00C8F5]/20" />
      </div>

      <div className="relative z-10 flex w-full max-w-lg flex-col items-center text-center">
        {/* Official TwinBridge AI Logo Mark */}
        <div className="tb-splash-logo-in relative mb-7 flex items-center justify-center">
          <div className="tb-hero-gradient tb-neon-glow flex h-20 w-20 items-center justify-center rounded-full text-white shadow-xl ring-4 ring-white/70 sm:h-24 sm:w-24 dark:ring-white/10">
            <Bot className="h-10 w-10 sm:h-12 sm:w-12" strokeWidth={1.9} />
          </div>
        </div>

        {/* Application Name */}
        <h1 className="tb-splash-title-in text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl dark:text-white">
          TwinBridge AI
        </h1>

        {/* Subtitle */}
        <p className="tb-splash-subtitle-in mt-3 max-w-md text-balance text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
          An Autonomous Dual-Agent Platform for Intelligent Client–Freelancer Collaboration
        </p>

        {/* Three-Dot Sequential Loading Indicator */}
        <div className="tb-splash-subtitle-in mt-9">
          <LoadingDots label="Loading TwinBridge AI" />
        </div>
      </div>
    </div>
  );
}
