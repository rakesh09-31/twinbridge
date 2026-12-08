interface NotificationPreferenceToggleProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

export function NotificationPreferenceToggle({
  label,
  description,
  checked,
  onChange,
  disabled = false,
}: NotificationPreferenceToggleProps) {
  return (
    <label className="flex items-center justify-between gap-4 rounded-xl border border-[#242424] bg-[#151515] px-4 py-3">
      <div>
        <p className="text-xs font-semibold text-white">{label}</p>
        <p className="text-[11px] text-zinc-400">{description}</p>
      </div>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-[#B85CFF]"
      />
    </label>
  );
}
