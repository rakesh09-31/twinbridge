import { REPORT_TYPE_OPTIONS, type ReportType } from '../../types/phase11';

interface ReportTypeSelectorProps {
  value: ReportType;
  onChange: (value: ReportType) => void;
}

export function ReportTypeSelector({ value, onChange }: ReportTypeSelectorProps) {
  return (
    <div className="flex flex-wrap gap-2">
      {REPORT_TYPE_OPTIONS.map((opt) => (
        <button
          key={opt.id}
          type="button"
          onClick={() => onChange(opt.id)}
          className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
            value === opt.id
              ? 'bg-gradient-to-r from-[#B85CFF] to-[#EC45F5] text-white'
              : 'border border-[#242424] bg-[#101010] text-zinc-400 hover:text-white'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
