'use strict';

const path = require('path');
const { MIN_CONFIDENCE } = require('../config/rules');

const MODEL_PATH = path.join(__dirname, '../../models/waste_yolov8n.onnx');
const INPUT_SIZE = 640;
const IOU_THRESHOLD = 0.45;

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Trained class index -> accepted_materials.code.
 * Fixed by the training export and must not be reordered.
 */
const YOLO_TO_DB_MATERIAL_CODE = {
  0: 'cardboard',         // Model: Cardboard -> DB: Cardboard (4 pts)
  1: 'can',               // Model: aluminum can -> DB: Aluminum Can (7 pts)
  2: 'plastic_bottle',    // Model: plastic-bottle -> DB: Plastic Bottle (5 pts)
  3: 'plastic_wrappers',  // Model: plastic-wrapper -> DB: Plastic Wrappers (2 pts)
};

let sessionPromise = null;

function visionUnavailable(message) {
  const error = new Error(message || 'The waste detection model is unavailable.');
  error.statusCode = 503;
  error.code = 'VISION_UNAVAILABLE';
  return error;
}

/**
 * Resolve the native inference stack through eval so @vercel/nft cannot trace
 * onnxruntime-node (~294 MB) or sharp into the serverless bundle. The legacy
 * in-process classifier is off in the cloud; the scanner runs inference on the
 * device. Only load these modules when VISION_ENABLED is explicitly true.
 */
let nativeDeps = null;
function loadNativeDeps() {
  if (process.env.VISION_ENABLED !== 'true') {
    throw visionUnavailable('In-process vision is disabled on this server.');
  }
  if (!nativeDeps) {
    const dynamicRequire = eval('require');
    nativeDeps = {
      ort: dynamicRequire('onnxruntime-node'),
      sharp: dynamicRequire('sharp'),
    };
  }
  return nativeDeps;
}

/** Lazily load the ONNX model once and reuse it for every frame. */
function getSession() {
  if (!sessionPromise) {
    const { ort } = loadNativeDeps();
    sessionPromise = ort.InferenceSession.create(MODEL_PATH).catch((error) => {
      sessionPromise = null;
      throw visionUnavailable(`The waste detection model could not be loaded: ${error.message}`);
    });
  }
  return sessionPromise;
}

/** Load the model at startup so the first kiosk frame does not pay the cost. */
async function warmup() {
  const session = await getSession();
  return session.inputNames;
}

async function preprocess(imageBuffer) {
  if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
    const error = new Error('A non-empty image frame is required.');
    error.statusCode = 422;
    error.code = 'INVALID_IMAGE';
    throw error;
  }

  const { ort, sharp } = loadNativeDeps();
  let raw;
  try {
    raw = await sharp(imageBuffer)
      .rotate()
      .resize(INPUT_SIZE, INPUT_SIZE, { fit: 'fill' })
      .toColourspace('srgb')
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch (error) {
    const invalid = new Error(`The image frame could not be decoded: ${error.message}`);
    invalid.statusCode = 422;
    invalid.code = 'INVALID_IMAGE';
    throw invalid;
  }

  const { data, info } = raw;
  if (info.width !== INPUT_SIZE || info.height !== INPUT_SIZE || info.channels < 3) {
    throw visionUnavailable('The image frame could not be normalised for detection.');
  }

  const plane = INPUT_SIZE * INPUT_SIZE;
  const tensorData = new Float32Array(3 * plane);
  const channels = info.channels;
  for (let pixel = 0, source = 0; pixel < plane; pixel += 1, source += channels) {
    tensorData[pixel] = data[source] / 255;
    tensorData[plane + pixel] = data[source + 1] / 255;
    tensorData[2 * plane + pixel] = data[source + 2] / 255;
  }

  return new ort.Tensor('float32', tensorData, [1, 3, INPUT_SIZE, INPUT_SIZE]);
}

function intersectionOverUnion(a, b) {
  const x1 = Math.max(a.x1, b.x1);
  const y1 = Math.max(a.y1, b.y1);
  const x2 = Math.min(a.x2, b.x2);
  const y2 = Math.min(a.y2, b.y2);
  const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (intersection === 0) return 0;

  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1);
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
  const union = areaA + areaB - intersection;
  return union <= 0 ? 0 : intersection / union;
}

function nonMaxSuppression(detections, iouThreshold = IOU_THRESHOLD) {
  const kept = [];
  const ordered = [...detections].sort((a, b) => b.score - a.score);
  const suppressed = new Set();

  for (let i = 0; i < ordered.length; i += 1) {
    if (suppressed.has(i)) continue;
    const candidate = ordered[i];
    kept.push(candidate);

    for (let j = i + 1; j < ordered.length; j += 1) {
      if (suppressed.has(j)) continue;
      if (ordered[j].classId !== candidate.classId) continue;
      if (intersectionOverUnion(candidate.box, ordered[j].box) > iouThreshold) {
        suppressed.add(j);
      }
    }
  }

  return kept.sort((a, b) => b.score - a.score);
}

/**
 * Parse a YOLOv8 export. Supports both [1, 4+classes, anchors] and
 * [1, anchors, 4+classes] layouts.
 */
function parseOutput(data, dims) {
  const channels = dims[1];
  const anchors = dims[2];
  const channelFirst = channels < anchors;
  const rows = channelFirst ? channels : anchors;
  const columns = channelFirst ? anchors : channels;
  const classCount = rows - 4;
  if (classCount < 1) return [];

  const valueAt = (row, column) =>
    channelFirst ? data[row * columns + column] : data[column * rows + row];

  const detections = [];
  for (let anchor = 0; anchor < columns; anchor += 1) {
    let bestClass = -1;
    let bestScore = 0;
    for (let classId = 0; classId < classCount; classId += 1) {
      const score = valueAt(4 + classId, anchor);
      if (score > bestScore) {
        bestScore = score;
        bestClass = classId;
      }
    }

    if (
      bestClass < 0 ||
      bestScore < MIN_CONFIDENCE ||
      !YOLO_TO_DB_MATERIAL_CODE[bestClass]
    ) {
      continue;
    }

    const cx = valueAt(0, anchor);
    const cy = valueAt(1, anchor);
    const width = valueAt(2, anchor);
    const height = valueAt(3, anchor);

    detections.push({
      classId: bestClass,
      materialCode: YOLO_TO_DB_MATERIAL_CODE[bestClass],
      score: bestScore,
      box: {
        x1: cx - width / 2,
        y1: cy - height / 2,
        x2: cx + width / 2,
        y2: cy + height / 2,
      },
    });
  }

  return nonMaxSuppression(detections);
}

/**
 * Run waste detection on one camera frame.
 *
 * Returns { detected, detection, detections } where detection is the
 * highest-confidence accepted item after NMS.
 */
async function detectWaste(imageBuffer) {
  const session = await getSession();
  const tensor = await preprocess(imageBuffer);
  const inputName = session.inputNames[0] || 'images';

  let output;
  try {
    const results = await session.run({ [inputName]: tensor });
    output = results[session.outputNames[0]];
  } catch (error) {
    throw visionUnavailable(`Waste detection failed: ${error.message}`);
  }

  if (!output || output.type !== 'float32' || !output.dims || output.dims.length !== 3) {
    throw visionUnavailable('The detection model returned an unexpected output.');
  }

  const detections = parseOutput(output.data, output.dims);
  if (detections.length === 0) {
    return { detected: false, detection: null, detections: [] };
  }

  const normalized = detections.map((item) => {
    const bbox = {
      x1: clamp01(item.box.x1 / INPUT_SIZE),
      y1: clamp01(item.box.y1 / INPUT_SIZE),
      x2: clamp01(item.box.x2 / INPUT_SIZE),
      y2: clamp01(item.box.y2 / INPUT_SIZE),
    };

    return {
      materialCode: item.materialCode,
      confidence: item.score,
      bbox,
      center: {
        x: (bbox.x1 + bbox.x2) / 2,
        y: (bbox.y1 + bbox.y2) / 2,
      },
    };
  });

  const [best] = normalized;
  return {
    detected: true,
    detection: best,
    detections: normalized,
  };
}

module.exports = {
  YOLO_TO_DB_MATERIAL_CODE,
  MIN_CONFIDENCE,
  IOU_THRESHOLD,
  warmup,
  detectWaste,
};
