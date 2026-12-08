'use strict';

const { Router } = require('express');
const { isIPv4 } = require('node:net');
const {
  recordEsp32Heartbeat: recordEsp32Memory,
  recordBinFill,
} = require('../services/hardwareStatusService');
const { recordEsp32Heartbeat } = require('../services/hardwareStatusStore');
const {
  recordDeviceHeartbeat,
  claimNextCommand,
  completeCommand,
  deferCommand,
} = require('../services/iotService');
const { errorResponse, successResponse } = require('../middleware/response');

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
 * Pushed periodically by the ESP32 subserver. This is the single ingest for
 * kiosk liveness, the ultrasonic bin fill level, and the device's latest
 * telemetry. It also hands the device its next outbound command.
 *
 * The firmware reads the top-level `command` field directly, so the response is
 * a flat `{ ok, command, commandId, params }` object rather than the usual
 * `{ success, data }` envelope.
 *
 * Body: { macAddress, unoLinked, status, wasteInChute, binFull,
 *         levels: { recyclable } }  (fillPercentage also accepted)
 */
router.post('/heartbeat', async (req, res) => {
  const body = req.body || {};
  const recyclable = body.levels?.recyclable ?? body.fillPercentage;
  const binFull = body.binFull === true;
  const ip = resolveSourceIp(req, body);
  const macAddress =
    typeof body.macAddress === 'string' ? body.macAddress.trim() : '';

  // Keep the in-process state fresh so the status rail still works if MySQL is
  // momentarily unreachable.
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

  let claimed = null;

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

    await recordDeviceHeartbeat({
      macAddress,
      localIp: ip,
      unoLinked: body.unoLinked,
      status: body.status,
      wasteInChute: body.wasteInChute,
      binFull,
      recyclableFillPercent: recyclable,
    });

    if (macAddress) {
      claimed = await claimNextCommand(macAddress);
    }
  } catch (error) {
    // Liveness must survive a database outage: the heartbeat still returns 200
    // and the in-memory state above serves /api/status until the next write.
    console.warn('[iot] Heartbeat persistence failed:', error.message);
  }

  return res.json({
    ok: true,
    command: claimed?.command ?? '',
    commandId: claimed?.id ?? null,
    params: claimed?.params ?? {},
  });
});

/**
 * POST /api/iot/command-ack
 *
 * Confirms a claimed command. Body: { macAddress, commandId, success, details }
 */
router.post('/command-ack', async (req, res) => {
  const { macAddress, commandId, success, details } = req.body || {};

  if (typeof macAddress !== 'string' || !macAddress.trim()) {
    return errorResponse(res, 422, 'INVALID_MAC', 'macAddress is required.');
  }

  const id = Number(commandId);
  if (!Number.isInteger(id) || id <= 0) {
    return errorResponse(res, 422, 'INVALID_COMMAND_ID', 'commandId is required.');
  }

  try {
    // A device that claimed a command but was not ready reports "busy"; the
    // command returns to the queue instead of being marked failed.
    if (success === false && details === 'busy') {
      const deferred = await deferCommand({
        macAddress: macAddress.trim(),
        commandId: id,
      });
      return successResponse(res, { deferred, commandId: id });
    }

    const completed = await completeCommand({
      macAddress: macAddress.trim(),
      commandId: id,
      success: success === true,
      details: details ?? null,
    });
    return successResponse(res, { completed, commandId: id });
  } catch (error) {
    console.warn('[iot] Command ack failed:', error.message);
    return errorResponse(res, 503, 'ACK_UNAVAILABLE', 'The command could not be acknowledged.');
  }
});

module.exports = router;
