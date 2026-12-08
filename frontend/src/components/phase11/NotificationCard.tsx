import { Link } from 'react-router-dom';
import type { UserNotificationRecord } from '../../types/phase11';

interface NotificationCardProps {
  item: UserNotificationRecord;
  onMarkRead: (id: string) => void;
  onDelete: (id: string) => void;
}

export function NotificationCard({ item, onMarkRead, onDelete }: NotificationCardProps) {
  const dest =
    item.action_url || (item.project_id ? `/app/projects/${item.project_id}/reports` : '/app/notifications');

  return (
    <div
      className={`rounded-2xl border p-4 transition ${
        item.is_read
          ? 'border-[#242424] bg-[#101010]'
          : 'border-[#B85CFF]/50 bg-[#151515] shadow-md shadow-purple-950/15'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-[#B85CFF]/20 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-[#B85CFF]">
              {item.category || 'project'}
            </span>
            {!item.is_read && (
              <span className="h-2 w-2 rounded-full bg-[#EC45F5]" title="Unread" />
            )}
            <span className="text-[11px] text-zinc-500">
              {item.created_at ? new Date(item.created_at).toLocaleString() : ''}
            </span>
          </div>
          <h4 className="mt-1.5 text-sm font-semibold text-white">{item.title}</h4>
          <p className="mt-1 text-xs text-zinc-300">{item.message}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={dest}
            className="rounded-xl border border-[#242424] bg-[#101010] px-3 py-1 text-xs font-semibold text-[#00C8F5] hover:border-[#00C8F5]"
          >
            Open
          </Link>
          {!item.is_read && (
            <button
              type="button"
              onClick={() => onMarkRead(item.id)}
              className="rounded-xl border border-[#242424] bg-[#101010] px-3 py-1 text-xs font-semibold text-zinc-300 hover:border-[#B85CFF] hover:text-white"
            >
              Mark Read
            </button>
          )}
          <button
            type="button"
            onClick={() => onDelete(item.id)}
            className="rounded-xl border border-[#242424] bg-[#101010] px-3 py-1 text-xs font-semibold text-zinc-400 hover:border-rose-500/50 hover:text-rose-300"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
