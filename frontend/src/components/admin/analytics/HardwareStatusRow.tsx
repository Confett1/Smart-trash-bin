const STATE_DOTS: Record<string, string> = {
  online: 'bg-intake',
  offline: 'bg-fault',
  unknown: 'bg-zinc-400',
};

interface HardwareStatusRowProps {
  name: string;
  state?: string;
  detail?: string | null;
}

export function HardwareStatusRow({ name, state, detail }: HardwareStatusRowProps) {
  const value = state ?? 'unknown';

  return (
    <div className="flex items-start justify-between gap-4 border-b border-zinc-100 py-3 last:border-0">
      <div className="min-w-0">
        <span className="font-data text-[11px] uppercase tracking-[0.14em] text-muted">
          {name}
        </span>
        {detail && (
          <p className="mt-0.5 font-data text-[9px] uppercase tracking-[0.12em] text-muted">
            {detail}
          </p>
        )}
      </div>
      <span className="flex shrink-0 items-center gap-2 font-data text-[11px] uppercase tracking-[0.14em] text-ink">
        <span
          aria-hidden
          className={`h-2 w-2 ${STATE_DOTS[value] ?? STATE_DOTS.unknown}`}
        />
        {value}
      </span>
    </div>
  );
}