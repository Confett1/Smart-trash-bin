'use client';

import type { Esp32CheckResult, StatusData } from '@/lib/adminTypes';
import { HardwareStatusRow } from './HardwareStatusRow';

interface HardwarePanelProps {
  hardware: StatusData | null;
  checking: boolean;
  probe: Esp32CheckResult | null;
  checkError: string | null;
  onCheckNow: () => void;
}

const ROWS = [
  { key: 'system', label: 'System' },
  { key: 'kiosk', label: 'Kiosk' },
  { key: 'camera', label: 'Camera' },
  { key: 'esp32', label: 'ESP32' },
] as const;

function formatAge(iso: string | null, referenceIso: string): string | null {
  if (!iso) return null;
  const timestamp = new Date(iso).getTime();
  // Use the server response time as the reference so this stays pure and
  // matches what the rest of the status payload was computed against.
  const reference = new Date(referenceIso).getTime();
  if (!Number.isFinite(timestamp) || !Number.isFinite(reference)) return null;
  const seconds = Math.max(0, Math.round((reference - timestamp) / 1000));
  if (seconds < 60) return `Last seen ${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `Last seen ${minutes}m ago`;
  return `Last seen ${Math.round(minutes / 60)}h ago`;
}

function rowDetail(
  key: (typeof ROWS)[number]['key'],
  hardware: StatusData,
): string | null {
  if (key !== 'esp32') return null;
  const lastSeen = formatAge(
    hardware.esp32_details?.last_seen_at ?? null,
    hardware.checked_at,
  );
  if (lastSeen) return lastSeen;
  return hardware.esp32 === 'unknown' ? 'No heartbeat yet' : null;
}

export function HardwarePanel({
  hardware,
  checking,
  probe,
  checkError,
  onCheckNow,
}: HardwarePanelProps) {
  return (
    <div className="border border-rule bg-paper">
      <div className="flex items-baseline justify-between gap-4 border-b border-rule px-4 py-3 sm:px-5">
        <h2 className="font-data text-[10px] uppercase tracking-[0.22em] text-ink">
          Hardware status
        </h2>
        <span className="font-data text-[10px] uppercase tracking-[0.14em] text-muted">
          Live
        </span>
      </div>

      {hardware ? (
        <div className="px-4 py-2 sm:px-5">
          {ROWS.map((row) => (
            <HardwareStatusRow
              key={row.key}
              name={row.label}
              state={hardware[row.key]}
              detail={rowDetail(row.key, hardware)}
            />
          ))}
          <p className="border-t border-rule py-3 font-data text-[10px] uppercase tracking-[0.12em] text-muted">
            Last checked {new Date(hardware.checked_at).toLocaleString()}
          </p>
        </div>
      ) : (
        <p className="px-4 py-5 text-sm leading-relaxed text-fault sm:px-5">
          Unable to fetch hardware status. Check the API connection.
        </p>
      )}

      <div className="border-t border-rule px-4 py-3 sm:px-5">
        <button
          type="button"
          onClick={onCheckNow}
          disabled={checking}
          className="flex h-10 w-full touch-manipulation items-center justify-center border border-ink bg-paper px-4 font-data text-[10px] uppercase tracking-[0.16em] text-ink transition-colors hover:bg-ink hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {checking ? 'Checking…' : 'Check now'}
        </button>

        {checkError && (
          <p className="mt-2 text-xs leading-relaxed text-fault">{checkError}</p>
        )}

        {probe && (
          <div className="mt-3 space-y-1">
            <p
              className={`font-data text-[10px] uppercase tracking-[0.14em] ${
                probe.reachable ? 'text-intake' : 'text-fault'
              }`}
            >
              ESP32 probe: {probe.reachable ? 'reachable' : 'unreachable'}
            </p>
            {probe.reachable ? (
              <p className="text-xs leading-relaxed text-muted">
                {probe.url ?? 'No address'}
                {probe.macAddress ? ` · ${probe.macAddress}` : ''}
                {probe.unoLinked === null
                  ? ''
                  : ` · UNO ${probe.unoLinked ? 'linked' : 'not linked'}`}
                {probe.recyclableFillPercent === null
                  ? ''
                  : ` · ${probe.recyclableFillPercent}% recyclable fill`}
              </p>
            ) : (
              <p className="text-xs leading-relaxed text-fault">
                {probe.error ?? 'No response from the ESP32.'}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
