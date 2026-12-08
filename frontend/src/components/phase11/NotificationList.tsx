import type { UserNotificationRecord } from '../../types/phase11';
import { NotificationCard } from './NotificationCard';

interface NotificationListProps {
  items: UserNotificationRecord[];
  onMarkRead: (id: string) => void;
  onDelete: (id: string) => void;
}

export function NotificationList({ items, onMarkRead, onDelete }: NotificationListProps) {
  if (!items.length) {
    return (
      <div className="rounded-2xl border border-dashed border-[#242424] bg-[#101010] p-8 text-center text-xs text-zinc-400">
        No notifications in this category yet.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((item) => (
        <NotificationCard
          key={item.id}
          item={item}
          onMarkRead={onMarkRead}
          onDelete={onDelete}
        />
      ))}
    </div>
  );
}
