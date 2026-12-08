'use client';

import { AdminSection } from '../AdminSection';
import { MetricCard } from './MetricCard';
import { HardwarePanel } from './HardwarePanel';
import { InventoryReadout } from './InventoryReadout';
import { BinFillCard } from './BinFillCard';
import type {
  StatusData,
  ReportsResponse,
  Esp32CheckResult,
} from '@/lib/adminTypes';

interface AnalyticsViewProps {
  hw: StatusData | null;
  riceInventory: number;
  reports: ReportsResponse['reports'] | null;
  hardwareChecking: boolean;
  hardwareProbe: Esp32CheckResult | null;
  hardwareCheckError: string | null;
  onCheckHardware: () => void;
}

export function AnalyticsView({
  hw,
  riceInventory,
  reports,
  hardwareChecking,
  hardwareProbe,
  hardwareCheckError,
  onCheckHardware,
}: AnalyticsViewProps) {
  return (
    <main className="mx-auto w-full max-w-[1400px] space-y-10 px-4 py-8 sm:px-6 lg:px-8">
      <AdminSection
        label="Station summary"
        title="Today at the bin"
        description="Telemetry feed pending"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Total deposits"
            value={reports?.summary.total_detected ?? '—'}
            hint="Accepted and rejected detections"
          />
          <MetricCard
            label="Points issued"
            value={reports?.summary.points_generated ?? '—'}
            hint="Accepted recyclables"
          />
          <MetricCard
            label="Rice dispensed"
            value={reports?.summary.packs_redeemed ?? '—'}
            hint="Confirmed packs"
          />
          <MetricCard
            label="Rice in vendo"
            value={riceInventory}
            hint="Active pack configuration"
          />
        </div>
      </AdminSection>

      <AdminSection
        label="Material intake"
        title="Waste breakdown"
        description="All accepted categories"
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {['Plastic bottles', 'Plastic wrappers', 'Paper materials', 'Cans', 'Cardboard'].map((label) => {
            const normalized = label.toLowerCase().replaceAll(' ', '_').replace('_bottles', '_bottle');
            const entry = reports?.waste_ranking.find((row: { type: string; quantity: number }) => row.type === normalized);
            return (
              <MetricCard key={label} label={label} value={entry?.quantity ?? '—'} />
            );
          })}
        </div>
      </AdminSection>

      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          <InventoryReadout riceInventory={riceInventory} />
          <BinFillCard binFill={hw?.bin_fill ?? null} checkedAt={hw?.checked_at ?? null} />
        </div>
        <div className="min-w-0">
          <HardwarePanel
            hardware={hw}
            checking={hardwareChecking}
            probe={hardwareProbe}
            checkError={hardwareCheckError}
            onCheckNow={onCheckHardware}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule py-5">
        <p className="font-data text-[10px] uppercase tracking-[0.14em] text-muted">
          Smart Trash Bin / Rice Vendo · Admin session ends after 10 minutes of inactivity
        </p>
      </div>
    </main>
  );
}
