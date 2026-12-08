import type { RicePrice } from '@/lib/ricePricing';

export interface BinFill {
  percentage: number;
  is_full: boolean;
  status_label: string;
  updated_at: string | null;
}

export interface Esp32Details {
  mac: string | null;
  uno_linked: boolean | null;
  ip: string | null;
  recyclable: number | null;
  bin_full: boolean | null;
  last_seen_at: string | null;
}

export interface StatusData {
  system: string;
  kiosk: string;
  camera: string;
  esp32: string;
  esp32_details?: Esp32Details;
  rice_inventory?: number;
  rice_pricing?: RicePrice[];
  bin_fill?: BinFill;
  checked_at: string;
  accepted_materials?: Array<{ code: string; label: string; points: number }>;
}

export interface Esp32CheckResult {
  reachable: boolean;
  httpStatus: number | null;
  url: string | null;
  source: string | null;
  macAddress: string | null;
  unoLinked: boolean | null;
  recyclableFillPercent: number | null;
  binFull: boolean | null;
  wasteInChute?: boolean | null;
  busy?: boolean | null;
  locked?: boolean | null;
  error: string | null;
}

export interface InventoryResponse {
  riceInventory: number;
}

export interface PricingResponse {
  ricePricing: RicePrice[];
}

export interface ReportsResponse {
  reports: {
    summary: {
      total_detected: number;
      points_generated: number;
      packs_redeemed: number;
    };
    waste_ranking: Array<{ type: string; quantity: number }>;
  };
}
