'use strict';

const config = require('../config');
const { getActiveEsp32Bin } = require('./hardwareStatusService');

const DEFAULT_TIMEOUT_MS = 25000;
const PER_PACK_BUDGET_MS = 4500;
const TIMEOUT_BUFFER_MS = 2000;

function normalizeTarget(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const value = raw.trim();
  const withScheme = /^https?:\/\//i.test(value) ? value : `http://${value}`;
  try {
    return new URL(withScheme).origin;
  } catch {
    return null;
  }
}

function resolveTarget() {
  const configured = normalizeTarget(config.esp32.binIp);
  if (configured) return { url: configured, source: 'env' };

  const bin = getActiveEsp32Bin();
  const discovered = normalizeTarget(bin?.ip);
  if (discovered) return { url: discovered, source: 'heartbeat' };

  return { url: null, source: null };
}

function readDispensedPacks(value, fallback) {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric >= 0 ? numeric : fallback;
}

async function triggerRiceDispense({
  quantity,
  packSize = '1/4',
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const packs = Number.isInteger(quantity) && quantity > 0 ? quantity : 1;
  const { url } = resolveTarget();

  if (!url) {
    return { triggered: false, error: 'BIN_OFFLINE_NO_IP' };
  }

  const effectiveTimeoutMs = Math.max(
    timeoutMs,
    packs * PER_PACK_BUDGET_MS + TIMEOUT_BUFFER_MS,
  );
  const target = `${url}/api/dispense?packs=${packs}&size=${encodeURIComponent(packSize)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);

  try {
    const response = await fetch(target, {
      method: 'POST',
      signal: controller.signal,
    });

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      return {
        triggered: false,
        error:
          (typeof data?.error === 'string' && data.error.trim()) ||
          `ESP32 responded with HTTP ${response.status}.`,
      };
    }

    return {
      triggered: true,
      dispensedPacks: readDispensedPacks(data?.dispensedPacks, packs),
      status:
        typeof data?.status === 'string' && data.status.trim()
          ? data.status.trim()
          : 'UNKNOWN',
    };
  } catch (error) {
    const timedOut = error.name === 'AbortError';
    const message = timedOut
      ? `ESP32 dispense timed out after ${effectiveTimeoutMs} ms.`
      : error.message;
    console.warn('[actuator] Rice dispense failed:', message);
    return { triggered: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { triggerRiceDispense };
