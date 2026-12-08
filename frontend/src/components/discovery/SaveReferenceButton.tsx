interface SaveReferenceButtonProps {
  isBookmarked: boolean;
  loading?: boolean;
  onToggle: () => void;
}

export function SaveReferenceButton({
  isBookmarked,
  loading = false,
  onToggle,
}: SaveReferenceButtonProps) {
  return (
    <button
      type="button"
      disabled={loading}
      onClick={onToggle}
      className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
        isBookmarked
          ? 'border-[#00C8F5] bg-[#00C8F5]/15 text-[#00C8F5]'
          : 'border-[#242424] bg-[#151515] text-zinc-300 hover:border-[#B85CFF] hover:text-white'
      }`}
    >
      {isBookmarked ? '★ Saved' : '☆ Save'}
    </button>
  );
}
