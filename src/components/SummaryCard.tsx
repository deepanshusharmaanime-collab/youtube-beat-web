import type { LucideIcon } from 'lucide-react';

interface SummaryCardProps {
  label: string;
  value: string;
  hint?: string;
  dotColor?: string;
  icon: LucideIcon;
}

export function SummaryCard({
  label,
  value,
  hint,
  dotColor,
  icon: Icon,
}: SummaryCardProps) {
  return (
    <div className="glass-panel flex flex-col gap-2.5 p-4 transition-colors hover:border-white/20">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-400">{label}</span>
        <Icon className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
      </div>
      <div className="flex items-center gap-2 min-w-0">
        {dotColor && (
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{
              backgroundColor: dotColor,
              boxShadow: `0 0 10px ${dotColor}`,
            }}
            aria-hidden="true"
          />
        )}
        <span className="truncate text-base font-semibold text-white tabular-nums">
          {value}
        </span>
      </div>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
