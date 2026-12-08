'use client';

import type { RicePrice } from '@/lib/ricePricing';

interface KioskSidebarProps {
  points: number;
  riceInventory: number;
  ricePricing: RicePrice[];
  busy?: boolean;
  onClaim: () => void;
  onOpenRedeem: () => void;
  onOpenIntake: () => void;
}

const HOPPER_CAPACITY = 50;
const SEGMENTS = 10;

export function KioskSidebar({
  points,
  riceInventory,
  ricePricing,
  busy = false,
  onClaim,
  onOpenRedeem,
  onOpenIntake,
}: KioskSidebarProps) {
  const outOfStock = riceInventory <= 0;
  const activePricing = ricePricing.filter((price) => price.is_active);
  const pricingAvailable = activePricing.length > 0;
  const packSizes = activePricing.map((price) => price.pack_size).join(' · ');
  const prices = activePricing.map((price) => price.points_price);
  const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
  const maxPrice = prices.length > 0 ? Math.max(...prices) : 0;
  const priceLabel = !pricingAvailable
    ? 'Pricing unavailable'
    : minPrice === maxPrice
      ? `${minPrice} points per pack`
      : `${minPrice}–${maxPrice} points per pack`;
  const filledSegments = Math.max(
    0,
    Math.min(SEGMENTS, Math.ceil((riceInventory / HOPPER_CAPACITY) * SEGMENTS)),
  );

  return (
    <aside className="flex min-h-0 flex-col gap-6 overflow-y-auto px-5 py-6 sm:px-6 lg:px-6 lg:py-7">
      <section aria-labelledby="saved-points" className="border border-rule p-4">
        <p
          id="saved-points"
          className="font-data text-[10px] uppercase tracking-[0.24em] text-muted"
        >
          Saved points
        </p>
        <h2 className="mt-2 font-display text-xl font-semibold leading-snug text-ink">
          Claim extra points or add existing points
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Move this session&apos;s points to a single-use code you can scan here
          whenever you are ready to redeem.
        </p>

        <div className="mt-4 grid gap-2">
          <button
            type="button"
            onClick={onOpenIntake}
            className="flex h-14 w-full touch-manipulation items-center justify-center bg-ink px-4 font-display text-sm font-semibold text-white transition-colors hover:bg-signal"
          >
            Points Intake
          </button>
          <button
            type="button"
            onClick={onClaim}
            disabled={points <= 0 || busy}
            className="flex h-14 w-full touch-manipulation items-center justify-center border border-ink bg-paper px-4 font-display text-sm font-semibold text-ink transition-colors hover:bg-zinc-50 active:bg-zinc-100 disabled:cursor-not-allowed disabled:border-rule disabled:text-muted disabled:hover:bg-paper"
          >
            {busy ? 'Creating claim' : 'Claim points'}
          </button>
        </div>

        {points <= 0 && (
          <p className="mt-3 font-data text-[10px] uppercase tracking-[0.12em] text-muted">
            Deposit an accepted item to earn points.
          </p>
        )}
      </section>

      <section>
        <div className="flex items-start justify-between gap-4">
          <p className="font-data text-[10px] uppercase tracking-[0.24em] text-muted">
            Rice vendo
          </p>
          <p className="max-w-[10rem] text-right font-data text-[10px] uppercase tracking-[0.16em] text-muted">
            {pricingAvailable ? `${packSizes} kg` : '—'}
          </p>
        </div>

        <div className="mt-3 flex items-end gap-2">
          <span className="font-display text-5xl font-extrabold leading-none tabular-nums text-ink xl:text-6xl">
            {riceInventory}
          </span>
          <span className="mb-1 font-data text-[10px] uppercase tracking-[0.14em] text-muted">
            remaining
          </span>
        </div>

        <div
          className="mt-4 flex gap-1"
          role="meter"
          aria-label="Rice pack stock"
          aria-valuemin={0}
          aria-valuemax={HOPPER_CAPACITY}
          aria-valuenow={Math.min(riceInventory, HOPPER_CAPACITY)}
        >
          {Array.from({ length: SEGMENTS }).map((_, index) => (
            <span
              key={index}
              className={`h-2 flex-1 ${index < filledSegments ? 'bg-signal' : 'bg-rule'}`}
            />
          ))}
        </div>

        <p className="mt-2 font-data text-[10px] uppercase tracking-[0.14em] text-muted">
          {priceLabel}
        </p>

        <button
          type="button"
          onClick={onOpenRedeem}
          disabled={outOfStock || !pricingAvailable}
          className="mt-4 flex h-16 w-full items-center justify-between bg-signal px-5 text-left text-white transition-colors hover:bg-blue-900 active:bg-blue-950 disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:text-zinc-600"
        >
          <span className="font-display text-lg font-bold">Redeem rice</span>
          <span className="font-data text-[10px] uppercase tracking-[0.16em] opacity-80">
            {outOfStock ? 'Empty' : pricingAvailable ? 'Open' : 'Unavailable'}
          </span>
        </button>

        {outOfStock && (
          <p className="mt-3 border-l-2 border-caution pl-3 text-sm leading-relaxed text-muted">
            Out of rice. Keep depositing — your points stay saved until stock
            returns.
          </p>
        )}

        {!outOfStock && !pricingAvailable && (
          <p className="mt-3 border-l-2 border-caution pl-3 text-sm leading-relaxed text-muted">
            Rice pricing is unavailable. Ask an operator for help.
          </p>
        )}
      </section>
    </aside>
  );
}
