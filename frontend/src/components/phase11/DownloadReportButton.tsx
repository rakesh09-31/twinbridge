interface DownloadReportButtonProps {
  loading?: boolean;
  onDownload: () => void;
}

export function DownloadReportButton({ loading = false, onDownload }: DownloadReportButtonProps) {
  return (
    <button
      type="button"
      disabled={loading}
      onClick={onDownload}
      className="rounded-xl border border-[#00C8F5]/50 bg-[#00C8F5]/15 px-3.5 py-1.5 text-xs font-semibold text-[#00C8F5] hover:bg-[#00C8F5]/25 disabled:opacity-50"
    >
      {loading ? 'Downloading…' : 'Download PDF'}
    </button>
  );
}
