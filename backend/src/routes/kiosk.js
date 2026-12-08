'use strict';

const { Router } = require('express');
const multer = require('multer');
const config = require('../config');
const { MIN_CONFIDENCE } = require('../config/rules');
const { findAcceptedMaterial } = require('../services/materialsService');
const {
  ensureSession,
  getActiveKioskSession,
  getLastDepositForSession,
  getSessionLedger,
  recordAcceptedDeposit,
} = require('../services/store');
const {
  updateTracks,
  markCounted,
  unmarkCounted,
  resetTracks,
  groupReadyItems,
  STILL_REQUIRED_MS,
} = require('../services/chuteTrackerService');
const {
  recordCameraHeartbeat,
  recordBinFill,
  getBinFill,
} = require('../services/hardwareStatusService');
const { enqueueForActiveDevice } = require('../services/iotService');
const { isTestingMode } = require('../services/requestContext');
const { errorResponse, successResponse } = require('../middleware/response');

const router = Router();

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const EVENT_ID_PATTERN = /^[A-Za-z0-9:_-]{8,128}$/;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

let lastSessionId = null;

// The heavy native inference stack is loaded lazily and only when the legacy
// in-process classifier is explicitly enabled. The hosted scanner classifies
// on-device, so production never resolves this module.
const VISION_SERVICE_PATH = '../services/visionService';
function loadVisionService() {
  // Resolve through eval so @vercel/nft cannot statically trace this module or
  // its native dependencies (onnxruntime-node, sharp). The hosted scanner
  // classifies on-device, so production never loads them.
  const dynamicRequire = eval('require');
  return dynamicRequire(VISION_SERVICE_PATH);
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
});

function uploadFrame(req, res, next) {
  upload.any()(req, res, (error) => {
    if (!error) return next();

    const tooLarge = error.code === 'LIMIT_FILE_SIZE';
    return errorResponse(
      res,
      tooLarge ? 413 : 400,
      tooLarge ? 'IMAGE_TOO_LARGE' : 'UPLOAD_FAILED',
      tooLarge
        ? 'The camera frame is too large. Send a smaller image.'
        : 'The camera frame could not be received.',
    );
  });
}

function parseBase64Image(body) {
  const raw = body?.image ?? body?.imageBase64 ?? body?.frame;
  if (typeof raw !== 'string' || raw.trim() === '') return null;

  const trimmed = raw.trim();
  const base64 = trimmed.startsWith('data:')
    ? trimmed.slice(trimmed.indexOf(',') + 1)
    : trimmed;

  if (!/^[A-Za-z0-9+/=\s]+$/.test(base64)) return null;

  const buffer = Buffer.from(base64, 'base64');
  return buffer.length > 0 ? buffer : null;
}

function resolveFrame(req) {
  const file = Array.isArray(req.files) ? req.files[0] : req.file;
  if (file?.buffer?.length) return file.buffer;
  return parseBase64Image(req.body);
}

function normalizeConfidence(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.min(1, Math.max(0, numeric));
}

function isSimulated() {
  return config.demoMode || isTestingMode();
}

/**
 * GET /api/kiosk/session/:sessionId
 *
 * Lightweight session sync for the main kiosk tablet. Returns the current
 * points plus the latest accepted deposit so the tablet can toast and update
 * its ledger when the dedicated chute scanner credits an item.
 */
router.get('/session/:sessionId', async (req, res) => {
  const { sessionId } = req.params;

  if (!SESSION_ID_PATTERN.test(sessionId)) {
    return errorResponse(res, 422, 'INVALID_SESSION', 'sessionId is not valid.');
  }

  const session = await ensureSession(sessionId);
  const deposit = await getLastDepositForSession(sessionId);
  const ledgerRows = await getSessionLedger(sessionId);

  let lastDeposit = null;
  if (deposit) {
    const material = await findAcceptedMaterial(deposit.type);
    lastDeposit = {
      event_id: deposit.event_id,
      type: deposit.type,
      label: material?.label ?? deposit.label,
      points: deposit.points,
      created_at: deposit.created_at,
    };
  }

  const ledger = await Promise.all(
    ledgerRows.map(async (row) => {
      const material = await findAcceptedMaterial(row.type);
      return {
        type: row.type,
        label: material?.label ?? row.type,
        quantity: row.quantity,
        points: row.points,
      };
    }),
  );

  return successResponse(res, {
    session_id: session.id,
    points: session.points,
    updated_at: session.updated_at,
    last_deposit: lastDeposit,
    ledger,
  });
});

/**
 * POST /api/kiosk/scanner-heartbeat
 *
 * Pinged by the chute scanner phone when its camera stream comes up and every
 * few seconds while it stays live, so the dashboard can show the camera as
 * ONLINE even between classification frames.
 */
router.post('/scanner-heartbeat', (req, res) => {
  recordCameraHeartbeat();
  return successResponse(res, {
    camera: 'online',
    checked_at: new Date().toISOString(),
  });
});

/**
 * POST /api/kiosk/telemetry
 *
 * Placeholder ingest for the ESP32/Arduino ultrasonic bin sensor. Accepts a
 * fill percentage (0–100) and an optional explicit full flag. The backend
 * derives the full/near-full status so the UI stays consistent.
 */
router.post('/telemetry', (req, res) => {
  const { fillPercentage, isFull } = req.body || {};
  const binFill = recordBinFill({ fillPercentage, isFull });

  if (!binFill) {
    return errorResponse(
      res,
      422,
      'INVALID_FILL_LEVEL',
      'fillPercentage must be a number between 0 and 100.',
    );
  }

  return successResponse(res, { bin_fill: binFill });
});

/**
 * POST /api/kiosk/deposit
 *
 * JSON deposit ingest used by the on-device scanner. The scanner runs YOLO in
 * the browser and posts the classified result here; the backend validates it,
 * credits the linked kiosk session idempotently, and records the actuator
 * outcome (simulated in demo/testing mode, queued for the real ESP32).
 *
 * Body: { event_id, type, confidence, session_id? }
 */
router.post('/deposit', async (req, res) => {
  const body = req.body || {};
  const { event_id, type } = body;

  if (typeof event_id !== 'string' || !EVENT_ID_PATTERN.test(event_id)) {
    return errorResponse(
      res,
      422,
      'INVALID_EVENT_ID',
      'event_id must be 8-128 characters of letters, numbers, :, _ or -.',
    );
  }

  const confidence = normalizeConfidence(body.confidence);
  if (confidence === null || confidence < MIN_CONFIDENCE) {
    return errorResponse(
      res,
      422,
      'LOW_CONFIDENCE',
      `Confidence must be at least ${MIN_CONFIDENCE}.`,
    );
  }

  const material = await findAcceptedMaterial(type);
  if (!material) {
    return errorResponse(
      res,
      422,
      'UNKNOWN_MATERIAL',
      `Material type "${type}" is not accepted.`,
    );
  }

  let sessionId = null;
  if (typeof body.session_id === 'string' && SESSION_ID_PATTERN.test(body.session_id)) {
    sessionId = body.session_id;
    await ensureSession(sessionId);
  } else {
    const activeSession = await getActiveKioskSession();
    if (!activeSession) {
      return errorResponse(
        res,
        409,
        'NO_ACTIVE_SESSION',
        'No kiosk session is active. Open the kiosk before depositing.',
      );
    }
    sessionId = activeSession.id;
  }

  const binFill = getBinFill();
  if (binFill.is_full) {
    return errorResponse(
      res,
      409,
      'BIN_FULL',
      'The recyclable bin is full. The item was not accepted.',
    );
  }

  const outcome = await recordAcceptedDeposit({
    eventId: event_id,
    type: material.type,
    label: material.label,
    points: material.points,
    confidence,
    sessionId,
  });

  let actuatorStatus;
  let actuator;

  if (isSimulated()) {
    actuatorStatus = 'simulated';
    actuator = { simulated: true, status: 'simulated' };
  } else if (outcome.duplicate) {
    actuatorStatus = 'already_recorded';
    actuator = { queued: false, status: 'already_recorded' };
  } else {
    const queued = await enqueueForActiveDevice({
      command: 'DROP',
      payload: { materialCounts: { [material.type]: 1 }, sessionId },
    });
    actuatorStatus = queued.queued ? 'queued' : 'unavailable';
    actuator = queued;
  }

  return successResponse(
    res,
    {
      accepted: true,
      duplicate: outcome.duplicate,
      deposit: outcome.deposit,
      points_earned: outcome.duplicate ? 0 : material.points,
      session_id: sessionId,
      session_points: outcome.session.points,
      actuator_status: actuatorStatus,
      actuator,
    },
    outcome.duplicate ? 200 : 201,
  );
});

/**
 * POST /api/kiosk/classify (legacy, local-only)
 *
 * In-process image classification. Disabled by default in the cloud because
 * the scanner runs inference on-device and image uploads exceed Vercel's 4.5 MB
 * body limit. Enable with VISION_ENABLED=true for offline LAN development.
 */
async function classifyFrame(req, res) {
  const { detectWaste } = loadVisionService();
  // Any frame proves the scanner camera is live, even with no active session.
  recordCameraHeartbeat();

  const activeSession = await getActiveKioskSession();
  if (!activeSession) {
    resetTracks();
    lastSessionId = null;
    return successResponse(res, {
      detected: false,
      reason: 'no_active_session',
      tracks: [],
    });
  }

  if (activeSession.id !== lastSessionId) {
    resetTracks();
    lastSessionId = activeSession.id;
  }

  const imageBuffer = resolveFrame(req);
  if (!imageBuffer) {
    return errorResponse(
      res,
      422,
      'INVALID_IMAGE',
      'Send a camera frame as multipart/form-data or a base64 image string.',
    );
  }

  if (imageBuffer.length > MAX_IMAGE_BYTES) {
    return errorResponse(
      res,
      413,
      'IMAGE_TOO_LARGE',
      'The camera frame is too large. Send a smaller image.',
    );
  }

  let result;
  try {
    result = await detectWaste(imageBuffer);
  } catch (error) {
    if (error.code === 'VISION_UNAVAILABLE' || error.code === 'INVALID_IMAGE') {
      return errorResponse(
        res,
        error.statusCode || 503,
        error.code,
        error.message,
      );
    }
    throw error;
  }

  const detections = result.detected ? result.detections || [] : [];
  const acceptedDetections = [];
  for (const detection of detections) {
    const material = await findAcceptedMaterial(detection.materialCode);
    if (material) acceptedDetections.push({ ...detection, material });
  }

  const now = Date.now();
  const { tracks, readyItems } = updateTracks(acceptedDetections, now);

  const materialByCode = new Map();
  for (const track of tracks) {
    if (!materialByCode.has(track.materialCode)) {
      materialByCode.set(
        track.materialCode,
        await findAcceptedMaterial(track.materialCode),
      );
    }
  }

  const trackPayload = tracks.map((track) => {
    const material = materialByCode.get(track.materialCode);
    return {
      id: track.id,
      materialCode: track.materialCode,
      label: material?.label ?? track.materialCode,
      points: material?.points ?? 0,
      confidence: Number(track.confidence.toFixed(3)),
      bbox: track.bbox,
      center: track.center,
      stillDurationMs: track.stillDurationMs,
      requiredMs: STILL_REQUIRED_MS,
      seenFrames: track.seenFrames,
      ready: track.ready,
      counted: track.counted,
    };
  });

  if (readyItems.length === 0) {
    if (tracks.length === 0) {
      return successResponse(res, { detected: false, tracks: [] });
    }

    const maxStillMs = tracks
      .filter((track) => now - track.lastSeenAt < 1)
      .reduce((max, track) => Math.max(max, track.stillDurationMs), 0);

    return successResponse(res, {
      detected: true,
      tracking: {
        status: 'holding',
        tracks: trackPayload,
        readyCount: 0,
        maxStillMs,
        requiredMs: STILL_REQUIRED_MS,
      },
    });
  }

  const binFill = getBinFill();
  if (binFill.is_full) {
    return successResponse(res, {
      detected: true,
      tracking: {
        status: 'bin_full',
        count: readyItems.length,
        tracks: trackPayload,
      },
      pointsEarned: 0,
    });
  }

  const groups = groupReadyItems(readyItems);
  const materialCounts = Object.fromEntries(
    groups.map((group) => [group.materialCode, group.quantity]),
  );

  let actuatorStatus;
  if (isSimulated()) {
    actuatorStatus = 'simulated';
  } else {
    const queued = await enqueueForActiveDevice({
      command: 'DROP',
      payload: { materialCounts, sessionId: activeSession.id },
    });
    actuatorStatus = queued.queued ? 'queued' : 'unavailable';
    if (!queued.queued) {
      return successResponse(res, {
        detected: true,
        tracking: {
          status: 'drop_failed',
          reason: queued.reason,
          tracks: trackPayload,
        },
        pointsEarned: 0,
      });
    }
  }

  for (const item of readyItems) {
    markCounted(item.id);
  }

  let totalPoints = 0;
  let sessionSnapshot = activeSession;

  try {
    for (const item of readyItems) {
      const material = materialByCode.get(item.materialCode);
      if (!material) continue;

      const outcome = await recordAcceptedDeposit({
        eventId: `chute-${item.id}`,
        type: material.type,
        label: material.label,
        points: material.points,
        confidence: Number(item.confidence.toFixed(3)),
        sessionId: activeSession.id,
      });

      sessionSnapshot = outcome.session;
      if (!outcome.duplicate) totalPoints += material.points;
    }
  } catch (error) {
    for (const item of readyItems) {
      unmarkCounted(item.id);
    }
    throw error;
  }

  const readyIds = new Set(readyItems.map((item) => item.id));
  const groupedItems = groups.map((group) => {
    const material = materialByCode.get(group.materialCode);
    return {
      materialCode: group.materialCode,
      label: material?.label ?? group.materialCode,
      quantity: group.quantity,
      points: (material?.points ?? 0) * group.quantity,
    };
  });

  return successResponse(
    res,
    {
      detected: true,
      tracking: {
        status: 'dropped',
        items: groupedItems,
        dropStatus: actuatorStatus,
        tracks: trackPayload.map((track) => ({
          ...track,
          counted: track.counted || readyIds.has(track.id),
          ready: false,
        })),
      },
      pointsEarned: totalPoints,
      totalSessionPoints: sessionSnapshot.points,
      actuator_status: actuatorStatus,
    },
    201,
  );
}

if (config.visionEnabled) {
  router.post('/classify', uploadFrame, classifyFrame);
} else {
  router.post('/classify', (req, res) =>
    errorResponse(
      res,
      503,
      'VISION_DISABLED',
      'Image classification runs on the scanner device. Post results to /api/kiosk/deposit.',
    ),
  );
}

module.exports = router;
