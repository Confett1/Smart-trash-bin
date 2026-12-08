'use client';

import type { BinFill } from '@/lib/adminTypes';

interface BinFillCardProps {
  binFill: BinFill | null;
  checkedAt?: string | null;
}

const SEGMENTS = 10;
const NEAR_FULL_THRESHOLD = 70;
const FULL_THRESHOLD = 85;
const STALE_AFTER_MS = 90 * 1000;

function formatLastSeen(iso: string): string | null {
  const timestamp = new Date(iso).getTime();
  if (!Number.isFinite(timestamp)) return null;
  return new Date(timestamp).toLocaleTimeString();
}

export function BinFillCard({ binFill, checkedAt }: BinFillCardProps) {
  const updatedAt = binFill?.updated_at
    ? new Date(binFill.updated_at).getTime()
    : NaN;
  // Compare against the server's response time, not the browser clock, so the
  // staleness decision is consistent and does not call Date.now() during render.
  const referenceAt = checkedAt ? new Date(checkedAt).getTime() : NaN;
  const hasReading = Number.isFinite(updatedAt);
  const isStale =
    hasReading &&
    Number.isFinite(referenceAt) &&
    referenceAt - updatedAt > STALE_AFTER_MS;
  const lastSeen = hasReading && binFill?.updated_at
    ? formatLastSeen(binFill.updated_at)
    : null;

  const percentage = binFill?.percentage ?? 0;
  const isFull = binFill?.is_full ?? false;

  const filled = hasReading
    ? Math.max(0, Math.min(SEGMENTS, Math.ceil((percentage / 100) * SEGMENTS)))
    : 0;

  const segmentColor =
    isFull || percentage >= FULL_THRESHOLD
      ? 'bg-fault'
      : percentage >= NEAR_FULL_THRESHOLD
        ? 'bg-caution'
        : 'bg-signal';

  const badge = !hasReading
    ? { label: 'Awaiting data', className: 'border-rule text-muted' }
    : isStale
      ? { label: 'Stale', className: 'border-caution text-caution' }
      : isFull
        ? { label: 'Full — empty bin', className: 'border-fault text-fault' }
        : percentage >= NEAR_FULL_THRESHOLD
          ? { label: binFill?.status_label ?? 'Near full', className: 'border-caution text-caution' }
          : { label: binFill?.status_label ?? 'Not full', className: 'border-intake text-intake' };

  const statusText = !hasReading
    ? 'Awaiting ultrasonic sensor data.'
    : isStale
      ? `No recent heartbeat${lastSeen ? ` — last seen ${lastSeen}` : ''}. The reading may be outdated.`
      : isFull
        ? 'Bin is full — waste intake paused.'
        : percentage >= NEAR_FULL_THRESHOLD
          ? 'Bin is nearing capacity.'
          : 'Bin has available capacity.';

  return (
    <div className="border border-rule bg-paper px-4 py-5 sm:px-5">
      <div className="flex items-center justify-between gap-4">
        <p className="font-data text-[10px] uppercase tracking-[0.16em] text-muted">
          Bin fill level
        </p>
        <span
          className={`border px-2 py-1 font-data text-[9px] uppercase tracking-[0.14em] ${badge.className}`}
        >
          {badge.label}
        </span>
      </div>

      <div className={`mt-3 flex items-end gap-2 ${isStale ? 'opacity-50' : ''}`}>
        <span className="font-display text-6xl font-extrabold leading-none tabular-nums text-ink">
          {hasReading ? `${Math.round(percentage)}%` : '--%'}
        </span>
      </div>

      <p className="mt-2 text-sm leading-relaxed text-muted">{statusText}</p>

      <div
        className={`mt-4 flex gap-1 ${isStale ? 'opacity-50' : ''}`}
        role="meter"
        aria-label="Bin fill level"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={hasReading ? Math.round(percentage) : 0}
      >
        {Array.from({ length: SEGMENTS }).map((_, index) => (
          <span
            key={index}
            className={`h-2 flex-1 ${index < filled ? segmentColor : 'bg-rule'}`}
          />
        ))}
      </div>

      <p className="mt-3 text-xs leading-relaxed text-muted">
        Read-only capacity status from ultrasonic bin sensors.
      </p>
    </div>
  );
}
