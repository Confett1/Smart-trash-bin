'use strict';

const { Router } = require('express');
const { successResponse } = require('../middleware/response');
const { getRiceInventory } = require('../services/store');
const { getRicePricing } = require('../services/pricingService');
const { getAcceptedMaterials } = require('../services/materialsService');
const {
  getCameraStatus,
  getEsp32Status,
  getEsp32Details,
  getBinFill,
} = require('../services/hardwareStatusService');
const { getEsp32State } = require('../services/hardwareStatusStore');

const router = Router();

/**
 * GET /api/status
 *
 * System health check. Returns binary online/offline states for
 * kiosk, camera, and ESP32. The camera state is derived from the scanner
 * heartbeat and the ESP32 state from the durable subserver heartbeat row.
 */
router.get('/', async (req, res) => {
  let ricePricing = [];
  try {
    ricePricing = await getRicePricing();
  } catch {
    // Pricing failures must not take down the hardware status rail.
  }

  // Prefer the durable MySQL heartbeat state; fall back to the in-memory
  // service when the database is unconfigured or unreachable.
  let esp32State = null;
  try {
    esp32State = await getEsp32State();
  } catch (error) {
    console.warn('[status] ESP32 state unavailable, using memory:', error.message);
  }

  const details = esp32State?.details || {};
  const esp32 = esp32State?.status ?? getEsp32Status();
  const esp32Details =
    esp32State && Object.keys(details).length > 0
      ? {
          mac: details.macAddress ?? null,
          uno_linked: details.unoLinked ?? null,
          ip: details.ipAddress ?? null,
          recyclable: details.recyclable ?? null,
          bin_full: details.binFull ?? null,
          last_seen_at: esp32State.last_seen_at,
        }
      : getEsp32Details();
  const binFill = details.bin_fill ?? getBinFill();

  return successResponse(res, {
    system:  'online',
    kiosk:   'online',
    camera:  getCameraStatus(),
    esp32,
    esp32_details: esp32Details,
    rice_inventory: await getRiceInventory(),
    rice_pricing: ricePricing,
    bin_fill: binFill,
    accepted_materials: Object.entries(await getAcceptedMaterials()).map(([code, material]) => ({
      code,
      ...material,
    })),
    checked_at: new Date().toISOString(),
  });
});

module.exports = router;
