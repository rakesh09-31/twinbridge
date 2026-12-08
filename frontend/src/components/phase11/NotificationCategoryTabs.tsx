interface NotificationCategoryTabsProps {
  activeCategory: string;
  onChange: (category: string) => void;
  unreadOnly: boolean;
  onToggleUnreadOnly: () => void;
}

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'project', label: 'Project' },
  { id: 'communication', label: 'Messages' },
  { id: 'approval', label: 'Approvals' },
  { id: 'ai', label: 'AI' },
  { id: 'report', label: 'Reports' },
];

export function NotificationCategoryTabs({
  activeCategory,
  onChange,
  unreadOnly,
  onToggleUnreadOnly,
}: NotificationCategoryTabsProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => onChange(c.id)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              activeCategory === c.id
                ? 'bg-gradient-to-r from-[#B85CFF] to-[#EC45F5] text-white'
                : 'border border-[#242424] bg-[#101010] text-zinc-400 hover:text-white'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={onToggleUnreadOnly}
        className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
          unreadOnly
            ? 'border-[#00C8F5] bg-[#00C8F5]/15 text-[#00C8F5]'
            : 'border-[#242424] bg-[#101010] text-zinc-400 hover:text-white'
        }`}
      >
        {unreadOnly ? 'Unread Only' : 'All Statuses'}
      </button>
    </div>
  );
}
