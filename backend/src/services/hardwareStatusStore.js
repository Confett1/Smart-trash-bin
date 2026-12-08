'use strict';

const config = require('../config');
const { getPool, isConfigured } = require('./mysql');

/**
 * Durable ESP32 hardware state.
 *
 * Heartbeats push the device online and persist its latest telemetry in the
 * live MySQL `hardware_status` row. This store intentionally bypasses the
 * MySQL/SQLite testing facade: hardware liveness is real-world state, not
 * sandbox data, so it always targets the live database. Callers fall back to
 * the in-memory service when the database is unavailable.
 */

const ESP32_COMPONENT = 'esp32';

function normalizePercentage(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.min(100, Math.max(0, numeric));
}

function normalizeDetails(details) {
  if (!details) return {};
  if (typeof details === 'object') return details;
  try {
    return JSON.parse(details);
  } catch {
    return {};
  }
}

function buildDetails(payload = {}) {
  return {
    macAddress:
      typeof payload.macAddress === 'string' && payload.macAddress.trim()
        ? payload.macAddress.trim()
        : null,
    unoLinked: typeof payload.unoLinked === 'boolean' ? payload.unoLinked : null,
    wasteInChute:
      typeof payload.wasteInChute === 'boolean' ? payload.wasteInChute : null,
    binFull: payload.binFull === true,
    recyclable: normalizePercentage(payload.recyclable),
    ipAddress:
      typeof payload.ipAddress === 'string' && payload.ipAddress.trim()
        ? payload.ipAddress.trim()
        : null,
    reportedStatus:
      typeof payload.status === 'string' && payload.status.trim()
        ? payload.status.trim()
        : null,
    bin_fill: payload.binFill || null,
  };
}

/**
 * Upsert the ESP32 heartbeat into `hardware_status`. Returns the persisted
 * details, or null when the database is not configured.
 */
async function recordEsp32Heartbeat(payload = {}) {
  if (!isConfigured()) return null;

  const details = buildDetails(payload);
  await getPool().execute(
    `INSERT INTO hardware_status (component, status, last_seen_at, details)
     VALUES (?, 'online', NOW(3), ?)
     ON DUPLICATE KEY UPDATE
       status = 'online',
       last_seen_at = NOW(3),
       details = VALUES(details)`,
    [ESP32_COMPONENT, JSON.stringify(details)],
  );

  return details;
}

/**
 * Read the persisted ESP32 state. The online/offline decision is derived from
 * `last_seen_at` so a device that stops sending heartbeats flips offline even
 * though its stored status row still says `online`.
 */
async function getEsp32State() {
  if (!isConfigured()) return null;

  const staleSeconds = Number.isFinite(config.esp32.staleSeconds)
    ? config.esp32.staleSeconds
    : 75;

  const [rows] = await getPool().execute(
    `SELECT status, last_seen_at, details,
            (TIMESTAMPDIFF(SECOND, last_seen_at, NOW(3)) <= ?) AS fresh
       FROM hardware_status
      WHERE component = ?`,
    [staleSeconds, ESP32_COMPONENT],
  );

  if (rows.length === 0) {
    return { status: 'unknown', last_seen_at: null, details: {} };
  }

  const row = rows[0];
  return {
    status: row.fresh ? 'online' : 'offline',
    last_seen_at: row.last_seen_at,
    details: normalizeDetails(row.details),
  };
}

/** Source IP recorded on the most recent heartbeat, if any. */
async function getLatestEsp32Ip() {
  const state = await getEsp32State();
  const ip = state?.details?.ipAddress;
  return typeof ip === 'string' && ip.trim() ? ip.trim() : null;
}

module.exports = {
  recordEsp32Heartbeat,
  getEsp32State,
  getLatestEsp32Ip,
};
