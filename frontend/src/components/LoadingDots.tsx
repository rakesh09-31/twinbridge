export function LoadingDots({ label = 'Initializing TwinBridge AI' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      className="flex items-center justify-center gap-2.5"
    >
      <span className="tb-loading-dot h-2.5 w-2.5 rounded-full bg-[#A66AFF] shadow-sm shadow-[#A66AFF]/40" />
      <span className="tb-loading-dot h-2.5 w-2.5 rounded-full bg-[#D65CF5] shadow-sm shadow-[#D65CF5]/40" />
      <span className="tb-loading-dot h-2.5 w-2.5 rounded-full bg-[#00C8F5] shadow-sm shadow-[#00C8F5]/40" />
      <span className="sr-only">{label}</span>
    </div>
  );
}
