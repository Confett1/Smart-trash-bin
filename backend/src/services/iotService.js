'use strict';

const { getPool, isConfigured, withTransaction } = require('./mysql');

/**
 * Outbound IoT command queue.
 *
 * The ESP32 lives behind NAT: it can call the cloud, but the cloud cannot call
 * its LAN IP. Commands are therefore persisted in MySQL and claimed by the
 * device on a heartbeat. Everything here targets the live database; hardware
 * liveness is real-world state and is never sandboxed.
 */

const ESP32_ONLINE_WINDOW_MS = 120 * 1000;

// A claim older than this is treated as abandoned: the device rebooted, the ack
// was lost, or it never ran the command. DROP-like commands are safe to retry;
// DISPENSE is not, so a stale dispense is failed for manual review instead of
// risking a double dispense.
const STALE_CLAIM_SECONDS = 300;
const SWEEP_INTERVAL_MS = 60 * 1000;
let lastSweepAt = 0;

function normalizeCommand(command) {
  const value = typeof command === 'string' ? command.trim().toUpperCase() : '';
  if (['DROP', 'DISPENSE', 'MAINTENANCE', 'RESET_NOW'].includes(value)) {
    return value;
  }
  return null;
}

function parsePayload(raw) {
  if (raw === null || raw === undefined) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/** Upsert the latest telemetry from an ESP32 heartbeat. */
async function recordDeviceHeartbeat(payload = {}) {
  if (!isConfigured()) return null;

  const macAddress =
    typeof payload.macAddress === 'string' ? payload.macAddress.trim() : '';
  if (!macAddress) return null;

  await getPool().execute(
    `INSERT INTO iot_devices
       (mac_address, local_ip, uno_linked, status, waste_in_chute, bin_full,
        recyclable_fill_percent, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NOW(3))
     ON DUPLICATE KEY UPDATE
       local_ip = VALUES(local_ip),
       uno_linked = VALUES(uno_linked),
       status = VALUES(status),
       waste_in_chute = VALUES(waste_in_chute),
       bin_full = VALUES(bin_full),
       recyclable_fill_percent = VALUES(recyclable_fill_percent),
       last_seen_at = NOW(3)`,
    [
      macAddress,
      payload.localIp ?? null,
      typeof payload.unoLinked === 'boolean' ? payload.unoLinked : null,
      typeof payload.status === 'string' ? payload.status : null,
      typeof payload.wasteInChute === 'boolean' ? payload.wasteInChute : null,
      typeof payload.binFull === 'boolean' ? payload.binFull : null,
      Number.isFinite(Number(payload.recyclableFillPercent))
        ? Math.min(100, Math.max(0, Math.round(Number(payload.recyclableFillPercent))))
        : null,
    ],
  );

  return { macAddress };
}

/**
 * Recover commands whose claim was never resolved. Requeue idempotent commands
 * and fail stale dispenses so an ambiguous physical action is never replayed.
 */
async function reclaimStaleCommands() {
  if (!isConfigured()) return { requeued: 0, failed: 0 };

  const pool = getPool();
  const cutoff = `NOW(3) - INTERVAL ${STALE_CLAIM_SECONDS} SECOND`;
  let requeued = 0;
  let failed = 0;

  try {
    const [requeue] = await pool.query(
      `UPDATE iot_commands
          SET status = 'PENDING', claimed_at = NULL
        WHERE status = 'CLAIMED'
          AND command <> 'DISPENSE'
          AND claimed_at IS NOT NULL
          AND claimed_at < ${cutoff}`,
    );
    requeued = requeue.affectedRows;

    const [fail] = await pool.query(
      `UPDATE iot_commands
          SET status = 'FAILED',
              completed_at = NOW(3),
              result_json = JSON_OBJECT('reason', 'stale_claim', 'manualReview', TRUE)
        WHERE status = 'CLAIMED'
          AND command = 'DISPENSE'
          AND claimed_at IS NOT NULL
          AND claimed_at < ${cutoff}`,
    );
    failed = fail.affectedRows;
    if (failed > 0) {
      console.warn(`[iot] ${failed} stale DISPENSE claim(s) flagged for manual review`);
    }
  } catch (error) {
    console.warn('[iot] Stale command sweep failed:', error.message);
  }

  return { requeued, failed };
}

/**
 * Atomically claim the oldest pending command for a device.
 *
 * `FOR UPDATE SKIP LOCKED` guarantees two concurrent heartbeats cannot claim
 * the same row: the second transaction skips the locked row and finds none.
 */
async function claimNextCommand(macAddress) {
  if (!isConfigured()) return null;
  if (typeof macAddress !== 'string' || !macAddress.trim()) return null;

  if (Date.now() - lastSweepAt >= SWEEP_INTERVAL_MS) {
    lastSweepAt = Date.now();
    await reclaimStaleCommands();
  }

  return withTransaction(async (connection) => {
    const [rows] = await connection.query(
      `SELECT id, command, payload_json
         FROM iot_commands
        WHERE mac_address = ? AND status = 'PENDING'
        ORDER BY created_at ASC, id ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED`,
      [macAddress],
    );

    if (rows.length === 0) return null;
    const row = rows[0];

    await connection.query(
      `UPDATE iot_commands
          SET status = 'CLAIMED', claimed_at = NOW(3)
        WHERE id = ?`,
      [row.id],
    );

    return {
      id: Number(row.id),
      command: row.command,
      params: parsePayload(row.payload_json),
    };
  });
}

/** Mark a claimed command COMPLETED or FAILED. */
async function completeCommand({ macAddress, commandId, success, details } = {}) {
  if (!isConfigured()) return false;
  if (typeof macAddress !== 'string' || !macAddress.trim()) return false;

  const id = Number(commandId);
  if (!Number.isInteger(id) || id <= 0) return false;

  const status = success ? 'COMPLETED' : 'FAILED';
  const result = details === undefined ? null : JSON.stringify(details);

  const [resultSet] = await getPool().execute(
    `UPDATE iot_commands
        SET status = ?, result_json = ?, completed_at = NOW(3)
      WHERE id = ? AND mac_address = ? AND status = 'CLAIMED'`,
    [status, result, id, macAddress],
  );

  return resultSet.affectedRows > 0;
}

/**
 * Return a claimed command to the queue because the device was not ready to run
 * it. This is safe: the device reports that it did not execute the command.
 */
async function deferCommand({ macAddress, commandId } = {}) {
  if (!isConfigured()) return false;
  if (typeof macAddress !== 'string' || !macAddress.trim()) return false;

  const id = Number(commandId);
  if (!Number.isInteger(id) || id <= 0) return false;

  const [resultSet] = await getPool().execute(
    `UPDATE iot_commands
        SET status = 'PENDING', claimed_at = NULL
      WHERE id = ? AND mac_address = ? AND status = 'CLAIMED'`,
    [id, macAddress.trim()],
  );

  return resultSet.affectedRows > 0;
}

/** Queue a command for a device. Returns the command id, or null. */
async function enqueueCommand({ macAddress, command, payload = {} } = {}) {
  if (!isConfigured()) return null;

  const normalized = normalizeCommand(command);
  if (!normalized) return null;
  if (typeof macAddress !== 'string' || !macAddress.trim()) return null;

  try {
    const [result] = await getPool().execute(
      `INSERT INTO iot_commands (mac_address, command, payload_json, status, created_at)
       VALUES (?, ?, ?, 'PENDING', NOW(3))`,
      [macAddress, normalized, JSON.stringify(payload ?? {})],
    );
    return Number(result.insertId);
  } catch (error) {
    // A missing device row (FK) means the bin has never checked in.
    console.warn('[iot] Could not queue command:', error.message);
    return null;
  }
}

/** Most recently seen device, used to target outbound commands. */
async function getLatestDevice() {
  if (!isConfigured()) return null;
  const [rows] = await getPool().query(
    `SELECT mac_address, local_ip, last_seen_at,
            (TIMESTAMPDIFF(SECOND, last_seen_at, NOW(3)) <= ?) AS fresh
       FROM iot_devices
      ORDER BY last_seen_at DESC
      LIMIT 1`,
    [Math.floor(ESP32_ONLINE_WINDOW_MS / 1000)],
  );
  if (rows.length === 0) return null;
  const row = rows[0];
  return {
    macAddress: row.mac_address,
    localIp: row.local_ip,
    lastSeenAt: row.last_seen_at,
    online: Boolean(row.fresh),
  };
}

/** Queue a command to the most recent device when no MAC is supplied. */
async function enqueueForActiveDevice({ command, payload, macAddress } = {}) {
  let targetMac = typeof macAddress === 'string' && macAddress.trim() ? macAddress.trim() : null;
  if (!targetMac) {
    const device = await getLatestDevice();
    targetMac = device?.macAddress ?? null;
  }
  if (!targetMac) return { queued: false, reason: 'NO_DEVICE', commandId: null };

  const commandId = await enqueueCommand({ macAddress: targetMac, command, payload });
  return {
    queued: commandId !== null,
    reason: commandId === null ? 'QUEUE_FAILED' : null,
    commandId,
    macAddress: targetMac,
  };
}

module.exports = {
  recordDeviceHeartbeat,
  claimNextCommand,
  completeCommand,
  deferCommand,
  reclaimStaleCommands,
  enqueueCommand,
  enqueueForActiveDevice,
  getLatestDevice,
};
