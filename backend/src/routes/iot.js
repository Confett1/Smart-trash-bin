'use strict';

const { Router } = require('express');
const { isIPv4 } = require('node:net');
const {
  recordEsp32Heartbeat: recordEsp32Memory,
  recordBinFill,
} = require('../services/hardwareStatusService');
const { recordEsp32Heartbeat } = require('../services/hardwareStatusStore');

const router = Router();

function normalizeIp(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Node reports IPv4 peers as IPv6-mapped addresses (::ffff:192.168.x.x).
  const candidate = trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
  if (!isIPv4(candidate) || candidate === '0.0.0.0') return null;
  return candidate;
}

function resolveSourceIp(req, body) {
  return (
    normalizeIp(body?.ip) ||
    normalizeIp(req.ip) ||
    normalizeIp(req.socket?.remoteAddress) ||
    null
  );
}

/**
 * POST /api/iot/heartbeat
 *
 * Pushed every 60 seconds by the ESP32 subserver. This is the single ingest for
 * kiosk liveness, the ultrasonic bin fill level, and the device's latest
 * telemetry. The response is a raw `{ command }` object — not the usual
 * `{ success, data }` envelope — because the firmware reads the top-level
 * `command` field directly.
 *
 * Body: { macAddress, unoLinked, status, wasteInChute, binFull,
 *         levels: { recyclable } }  (fillPercentage also accepted)
 */
router.post('/heartbeat', async (req, res) => {
  const body = req.body || {};
  const recyclable = body.levels?.recyclable ?? body.fillPercentage;
  const binFull = body.binFull === true;
  const ip = resolveSourceIp(req, body);

  // Keep the in-process state fresh so the status rail still works if MySQL is
  // momentarily unreachable. The actuator also resolves this registry when no
  // explicit ESP32_BIN_IP is configured.
  recordEsp32Memory({
    macAddress: body.macAddress,
    ip,
    status: body.status,
    unoLinked: body.unoLinked,
  });
  const binFill =
    recyclable !== undefined && recyclable !== null
      ? recordBinFill({ fillPercentage: recyclable, isFull: binFull })
      : null;

  try {
    await recordEsp32Heartbeat({
      macAddress: body.macAddress,
      unoLinked: body.unoLinked,
      status: body.status,
      wasteInChute: body.wasteInChute,
      binFull,
      recyclable,
      ipAddress: ip,
      binFill,
    });
  } catch (error) {
    // Liveness must survive a database outage: the heartbeat still returns 200
    // and the in-memory state above serves /api/status until the next write.
    console.warn('[iot] ESP32 heartbeat not persisted:', error.message);
  }

  return res.json({ command: 'ACTIVE' });
});

module.exports = router;
