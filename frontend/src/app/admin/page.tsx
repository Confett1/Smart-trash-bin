'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AdminHeader, type AdminTab } from '@/components/admin/AdminHeader';
import { AnalyticsView } from '@/components/admin/analytics';
import { ReportsView } from '@/components/admin/reports';
import { VendoView } from '@/components/admin/vendo';
import { Loader } from '@/components/Loader';
import { useAdminInactivityLogout } from '@/hooks/useAdminInactivityLogout';
import { api } from '@/lib/api';
import type { RicePrice } from '@/lib/ricePricing';
import {
  ADMIN_TOKEN_KEY,
  clearAdminSession,
  isAuthFailure,
} from '@/lib/adminSession';
import type {
  StatusData,
  InventoryResponse,
  PricingResponse,
  ReportsResponse,
  Esp32CheckResult,
} from '@/lib/adminTypes';

type MaterialConfig = { code: string; label: string; points: number };

function toMaterialList(value: unknown): MaterialConfig[] {
  if (Array.isArray(value)) return value as MaterialConfig[];
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([code, entry]) => {
      if (!entry || typeof entry !== 'object') return [];
      const { label, points } = entry as { label?: unknown; points?: unknown };
      if (typeof label !== 'string' || typeof points !== 'number') return [];
      return [{ code, label, points }];
    });
  }
  return [];
}

export default function AdminPage() {
  const [hw, setHw] = useState<StatusData | null>(null);
  const [loading, setLoading] = useState(true);
  const [riceInventory, setRiceInventory] = useState(0);
  const [addAmount, setAddAmount] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [addMessage, setAddMessage] = useState<string | null>(null);
  const [ricePricing, setRicePricing] = useState<RicePrice[]>([]);
  const [pricingBusy, setPricingBusy] = useState(false);
  const [pricingMessage, setPricingMessage] = useState<string | null>(null);
  const [reports, setReports] = useState<ReportsResponse['reports'] | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>('analytics');
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [materials, setMaterials] = useState<MaterialConfig[]>([]);
  const [materialsBusy, setMaterialsBusy] = useState(false);
  const [materialsMessage, setMaterialsMessage] = useState<string | null>(null);
  const [hardwareChecking, setHardwareChecking] = useState(false);
  const [hardwareProbe, setHardwareProbe] = useState<Esp32CheckResult | null>(null);
  const [hardwareCheckError, setHardwareCheckError] = useState<string | null>(null);
  const router = useRouter();

  const { warningSeconds, stayActive } = useAdminInactivityLogout();

  const logout = useCallback(() => {
    clearAdminSession();
    router.replace('/admin/login');
  }, [router]);

  const handleCheckHardware = useCallback(async () => {
    const token = window.localStorage.getItem(ADMIN_TOKEN_KEY);
    if (!token || hardwareChecking) return;

    setHardwareChecking(true);
    setHardwareCheckError(null);

    const [statusRes, probeRes] = await Promise.all([
      api<StatusData>('/api/status'),
      api<Esp32CheckResult>('/api/admin/hardware/esp32-check', {
        headers: { Authorization: `Bearer ${token}` },
      }),
    ]);

    if (isAuthFailure(probeRes)) {
      setHardwareChecking(false);
      logout();
      return;
    }

    if (statusRes.success && statusRes.data) {
      setHw(statusRes.data);
    }

    if (probeRes.success && probeRes.data) {
      setHardwareProbe(probeRes.data);
    } else {
      setHardwareProbe(null);
      setHardwareCheckError(
        probeRes.error?.message ??
          statusRes.error?.message ??
          'The hardware check could not be completed.',
      );
    }

    if (!statusRes.success && probeRes.success) {
      setHardwareCheckError(
        statusRes.error?.message ?? 'Hardware status could not be refreshed.',
      );
    }

    setHardwareChecking(false);
  }, [hardwareChecking, logout]);

  useEffect(() => {
    const token = window.localStorage.getItem(ADMIN_TOKEN_KEY);
    if (!token) {
      router.replace('/admin/login');
      return;
    }

    let cancelled = false;

    async function fetchData() {
      const [statusRes, inventoryRes, pricingRes, reportsRes] = await Promise.all([
        api<StatusData>('/api/status'),
        api<InventoryResponse>('/api/admin/inventory', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        api<PricingResponse>('/api/admin/rice-pricing', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        api<ReportsResponse>('/api/admin/reports', {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);

      if (cancelled) return;

      if (statusRes.success && statusRes.data) {
        setHw(statusRes.data);
        setMaterials(toMaterialList(statusRes.data.accepted_materials));
      }

      if (isAuthFailure(inventoryRes) || isAuthFailure(pricingRes) || isAuthFailure(reportsRes)) {
        logout();
        return;
      }

      if (inventoryRes.success && inventoryRes.data) {
        setRiceInventory(inventoryRes.data.riceInventory);
      }

      if (pricingRes.success && pricingRes.data) {
        setRicePricing(pricingRes.data.ricePricing);
      }

      if (reportsRes.success && reportsRes.data) {
        setReports(reportsRes.data.reports);
      }

      setLoading(false);
    }

    void fetchData();

    return () => {
      cancelled = true;
    };
  }, [logout, router]);

  // Poll the status rail so live hardware heartbeats (camera, bin fill) update
  // without a manual refresh. Materials are left to the initial load so unsaved
  // point edits in the vendo tab are not reset.
  useEffect(() => {
    const token = window.localStorage.getItem(ADMIN_TOKEN_KEY);
    if (!token) return;

    const timer = window.setInterval(async () => {
      const [statusRes, inventoryRes] = await Promise.all([
        api<StatusData>('/api/status'),
        api<InventoryResponse>('/api/admin/inventory', {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);

      if (statusRes.success && statusRes.data) setHw(statusRes.data);

      if (isAuthFailure(inventoryRes)) {
        logout();
        return;
      }

      if (inventoryRes.success && inventoryRes.data) {
        setRiceInventory(inventoryRes.data.riceInventory);
      }
    }, 10000);

    return () => window.clearInterval(timer);
  }, [logout]);

  async function handleAddRice() {
    const amount = Number.parseInt(addAmount, 10);
    const token = window.localStorage.getItem(ADMIN_TOKEN_KEY);

    if (!(amount > 0) || !token || addBusy) return;

    setAddBusy(true);
    setAddMessage(null);

    const res = await api<InventoryResponse>('/api/admin/inventory', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ amount }),
    });

    if (isAuthFailure(res)) {
      logout();
      return;
    }

    if (res.success && res.data) {
      setRiceInventory(res.data.riceInventory);
      setAddAmount('');
      setAddMessage(`Added ${amount} pack${amount === 1 ? '' : 's'}.`);
    } else {
      setAddMessage(res.error?.message ?? 'Could not add stock.');
    }

    setAddBusy(false);
  }

  function openResetConfirm() {
    setResetConfirmOpen(true);
  }

  async function handleResetInventory() {
    const token = window.localStorage.getItem(ADMIN_TOKEN_KEY);
    if (!token || addBusy) return;

    setAddBusy(true);
    setAddMessage(null);
    const res = await api<InventoryResponse>('/api/admin/inventory/reset', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` },
    });

    if (isAuthFailure(res)) {
      logout();
      return;
    }

    if (res.success && res.data) {
      setRiceInventory(res.data.riceInventory);
      setAddMessage('Rice inventory reset to 0 packs.');
    } else {
      setAddMessage(res.error?.message ?? 'Could not reset inventory.');
    }
    setAddBusy(false);
  }

  async function handleUpdatePricing(
    packSize: string,
    pointsPrice: number,
    isActive: boolean,
  ) {
    const token = window.localStorage.getItem(ADMIN_TOKEN_KEY);

    if (!token || pricingBusy) return;

    setPricingBusy(true);
    setPricingMessage(null);

    const res = await api<PricingResponse>('/api/admin/rice-pricing', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        pack_size: packSize,
        points_price: pointsPrice,
        is_active: isActive,
      }),
    });

    if (isAuthFailure(res)) {
      logout();
      return;
    }

    if (res.success && res.data) {
      setRicePricing(res.data.ricePricing);
      setPricingMessage(
        `${packSize} kg updated to ${pointsPrice} points${
          isActive ? '' : ' and hidden'
        }.`,
      );
    } else {
      setPricingMessage(res.error?.message ?? 'Could not update rice pricing.');
    }

    setPricingBusy(false);
  }

  async function handleSaveMaterial(code: string, points: number) {
    const token = window.localStorage.getItem(ADMIN_TOKEN_KEY);
    if (!token || materialsBusy) return;
    setMaterialsBusy(true);
    setMaterialsMessage(null);
    const res = await api<{ acceptedMaterials: unknown }>('/api/admin/materials', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ code, points }),
    });
    if (isAuthFailure(res)) {
      logout();
      setMaterialsBusy(false);
      return;
    }
    if (res.success && res.data) {
      setMaterials(toMaterialList(res.data.acceptedMaterials));
      setMaterialsMessage('Material points updated.');
    } else {
      setMaterialsMessage(res.error?.message ?? 'Could not update material points.');
    }
    setMaterialsBusy(false);
  }

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-zinc-50">
        <Loader label="Reading admin session" />
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-zinc-50 text-ink">
      <AdminHeader
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onLogout={logout}
        idleWarningSeconds={warningSeconds}
        onStayActive={stayActive}
      />

      {activeTab === 'analytics' ? (
        <AnalyticsView
          hw={hw}
          riceInventory={riceInventory}
          reports={reports}
          hardwareChecking={hardwareChecking}
          hardwareProbe={hardwareProbe}
          hardwareCheckError={hardwareCheckError}
          onCheckHardware={handleCheckHardware}
        />
      ) : activeTab === 'vendo' ? (
        <VendoView
          riceInventory={riceInventory}
          amount={addAmount}
          inventoryBusy={addBusy}
          inventoryMessage={addMessage}
          pricing={ricePricing}
          pricingBusy={pricingBusy}
          pricingMessage={pricingMessage}
          onAmountChange={setAddAmount}
          onAddRice={handleAddRice}
          onResetInventory={handleResetInventory}
          onSavePricing={handleUpdatePricing}
          onOpenResetConfirm={openResetConfirm}
          onCloseResetConfirm={() => setResetConfirmOpen(false)}
          resetConfirmOpen={resetConfirmOpen}
          materials={materials}
          materialsBusy={materialsBusy}
          materialsMessage={materialsMessage}
          onSaveMaterial={handleSaveMaterial}
        />
      ) : (
        <ReportsView onAuthFailure={logout} />
      )}
    </div>
  );
}
