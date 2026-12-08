import { ArrowRight, Bot, Compass, Layers, Loader2 } from 'lucide-react';
import { Link, Navigate } from 'react-router-dom';
import { getDashboardPathForRole, useAuth } from '../contexts/AuthContext';

export function HomePage() {
  const { user, role, loading } = useAuth();

  if (loading) {
    return (
      <main className="flex min-h-[75vh] items-center justify-center px-4">
        <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-6 py-4 shadow-sm dark:border-[#242424] dark:bg-[#101010]">
          <div className="tb-hero-gradient flex h-8 w-8 items-center justify-center rounded-full text-white">
            <Bot className="h-4 w-4" />
          </div>
          <Loader2 className="h-4 w-4 animate-spin text-[#B85CFF]" />
          <span className="text-sm font-medium text-slate-900 dark:text-white">
            Loading TwinBridge AI...
          </span>
        </div>
      </main>
    );
  }

  if (user && role) {
    return <Navigate to={getDashboardPathForRole(role)} replace />;
  }

  return (
    <main className="mx-auto max-w-[720px] space-y-6 px-4 py-10 sm:py-16">
      {/* Hero Banner */}
      <section className="tb-hero-gradient tb-neon-glow rounded-3xl p-8 text-white shadow-xl sm:p-10">
        <div className="space-y-4">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Two AI Assistants. One Shared Vision.
          </h1>
          <p className="max-w-xl text-sm leading-relaxed text-white/90 sm:text-base">
            Connect, collaborate and build projects together with intelligent AI assistance.
          </p>

          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              to="/register"
              className="inline-flex items-center gap-2 rounded-full bg-[#050505] px-6 py-2.5 text-xs font-bold text-white transition hover:bg-[#151515]"
            >
              Get Started
              <ArrowRight className="h-4 w-4 text-[#00C8F5]" />
            </Link>
            <Link
              to="/login"
              className="inline-flex items-center gap-2 rounded-full border border-white/40 bg-white/15 px-6 py-2.5 text-xs font-bold text-white transition hover:bg-white/25"
            >
              Sign In
            </Link>
          </div>
        </div>
      </section>

      {/* Feature Highlights */}
      <section aria-label="Platform Features" className="grid gap-4 sm:grid-cols-3">
        <article className="rounded-2xl border border-slate-200 bg-white p-5 transition hover:border-[#B85CFF]/50 dark:border-[#242424] dark:bg-[#101010]">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#B85CFF]/15 text-[#B85CFF]">
            <Compass className="h-5 w-5" />
          </div>
          <h2 className="mt-3.5 text-sm font-bold text-slate-900 dark:text-white">
            Find projects and collaborators
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-[#A5A5A5]">
            Discover project briefs, invite skilled creators, and manage active work in one place.
          </p>
        </article>

        <article className="rounded-2xl border border-slate-200 bg-white p-5 transition hover:border-[#EC45F5]/50 dark:border-[#242424] dark:bg-[#101010]">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#EC45F5]/15 text-[#EC45F5]">
            <Layers className="h-5 w-5" />
          </div>
          <h2 className="mt-3.5 text-sm font-bold text-slate-900 dark:text-white">
            Showcase your skills and portfolio
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-[#A5A5A5]">
            Highlight your expertise, share past work, and build trust with clients.
          </p>
        </article>

        <article className="rounded-2xl border border-slate-200 bg-white p-5 transition hover:border-[#00C8F5]/50 dark:border-[#242424] dark:bg-[#101010]">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#00C8F5]/15 text-[#00C8F5]">
            <Bot className="h-5 w-5" />
          </div>
          <h2 className="mt-3.5 text-sm font-bold text-slate-900 dark:text-white">
            Collaborate using AI assistants
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-[#A5A5A5]">
            Clarify requirements, plan milestones, and keep every decision human-approved.
          </p>
        </article>
      </section>
    </main>
  );
}
