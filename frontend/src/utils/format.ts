import type { InvitationStatus, ProjectStatus, ProjectVisibility } from '../types/portal';

export function formatBudgetRange(
  min: number | null,
  max: number | null,
  currency = 'USD',
): string {
  if (min === null && max === null) return 'Not specified';
  const fmt = (val: number) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: 0,
    }).format(val);

  if (min !== null && max !== null) {
    return min === max ? fmt(min) : `${fmt(min)} – ${fmt(max)}`;
  }
  if (min !== null) return `From ${fmt(min)}`;
  return `Up to ${fmt(max as number)}`;
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return 'No deadline';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return 'Unknown size';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getProjectStatusBadge(status: ProjectStatus): string {
  switch (status) {
    case 'active':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
    case 'completed':
      return 'bg-blue-100 text-blue-800 dark:bg-sky-950/60 dark:text-sky-300';
    case 'in_review':
    case 'clarifying':
      return 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300';
    case 'archived':
      return 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
    default:
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
  }
}

export function getVisibilityBadge(visibility: ProjectVisibility): string {
  switch (visibility) {
    case 'public':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300';
    case 'invited':
      return 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300';
    default:
      return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
}

export function getInvitationStatusBadge(status: InvitationStatus): string {
  switch (status) {
    case 'accepted':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
    case 'declined':
    case 'removed':
      return 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300';
    default:
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
  }
}
