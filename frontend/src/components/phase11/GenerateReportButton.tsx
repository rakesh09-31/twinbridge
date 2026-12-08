interface GenerateReportButtonProps {
  loading: boolean;
  onGenerate: () => void;
}

export function GenerateReportButton({ loading, onGenerate }: GenerateReportButtonProps) {
  return (
    <button
      type="button"
      disabled={loading}
      onClick={onGenerate}
      className="tb-hero-gradient rounded-xl px-5 py-2.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
    >
      {loading ? 'Generating PDF…' : 'Generate PDF Report'}
    </button>
  );
}
