'use strict';

const config = require('../config');
const { getLatestEsp32Ip } = require('./hardwareStatusStore');

const REQUEST_TIMEOUT_MS = 3000;

function normalizeUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const value = raw.trim();
  const withScheme = /^https?:\/\//i.test(value) ? value : `http://${value}`;
  try {
    return new URL(withScheme).origin;
  } catch {
    return null;
  }
}

/**
 * Resolve the ESP32 base URL. An explicit ESP32_URL wins; otherwise use the
 * source IP captured from the most recent heartbeat.
 */
async function resolveEsp32Target() {
  const configured = normalizeUrl(config.esp32.url);
  if (configured) return { url: configured, source: 'env' };

  let ip = null;
  try {
    ip = await getLatestEsp32Ip();
  } catch {
    // A missing/unreachable database should not crash diagnostics.
  }

  const discovered = normalizeUrl(ip);
  if (discovered) return { url: discovered, source: 'heartbeat' };
  return { url: null, source: null };
}

function readNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Ask the ESP32 subserver for its live status over the LAN.
 *
 * Returns a flat result intended for both the CLI and the admin diagnostic
 * route: { reachable, httpStatus, url, macAddress, unoLinked,
 *           recyclableFillPercent, binFull, error }.
 */
async function checkEsp32() {
  const { url, source } = await resolveEsp32Target();

  if (!url) {
    return {
      reachable: false,
      httpStatus: null,
      url: null,
      source: null,
      macAddress: null,
      unoLinked: null,
      recyclableFillPercent: null,
      binFull: null,
      error:
        'No ESP32 address available. Set ESP32_URL or send a heartbeat first.',
    };
  }

  const target = `${url}/api/status`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(target, { signal: controller.signal });
    const httpStatus = response.status;

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    const reachable = response.ok && data !== null;

    return {
      reachable,
      httpStatus,
      url: target,
      source,
      macAddress: data?.macAddress ?? null,
      unoLinked:
        typeof data?.unoLinked === 'boolean' ? data.unoLinked : null,
      recyclableFillPercent: readNumber(data?.recyclableFillPercent),
      binFull: typeof data?.binFull === 'boolean' ? data.binFull : null,
      wasteInChute:
        typeof data?.wasteInChute === 'boolean' ? data.wasteInChute : null,
      busy: typeof data?.busy === 'boolean' ? data.busy : null,
      locked: typeof data?.locked === 'boolean' ? data.locked : null,
      error: reachable
        ? null
        : data === null
          ? `Reached ${target} but the response was not valid JSON.`
          : `ESP32 responded with HTTP ${httpStatus}.`,
    };
  } catch (error) {
    const timedOut = error.name === 'AbortError';
    return {
      reachable: false,
      httpStatus: null,
      url: target,
      source,
      macAddress: null,
      unoLinked: null,
      recyclableFillPercent: null,
      binFull: null,
      error: timedOut
        ? `Timed out after ${REQUEST_TIMEOUT_MS} ms contacting ${target}.`
        : `Could not reach ${target}: ${error.message}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { checkEsp32, resolveEsp32Target };
