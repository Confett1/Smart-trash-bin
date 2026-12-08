'use client';

import type { InferenceSession, Tensor } from 'onnxruntime-web';

/**
 * Client-side YOLOv8n waste detector.
 *
 * The model runs in the scanner's browser via onnxruntime-web (WASM). Only the
 * classified result is sent to the backend, so no image frames leave the phone.
 */

export interface NormalizedBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Detection {
  materialCode: string;
  confidence: number;
  bbox: NormalizedBox;
  center: { x: number; y: number };
}

type OrtModule = typeof import('onnxruntime-web');

const MODEL_URL =
  process.env.NEXT_PUBLIC_MODEL_URL || '/models/waste_yolov8n.onnx';
const INPUT_SIZE = 640;
const IOU_THRESHOLD = 0.45;
const MIN_CONFIDENCE = 0.75;
const PAD_RGB = 114;
const INPUT_NAME_FALLBACK = 'images';

/** Fixed by the training export and must not be reordered. */
const YOLO_TO_DB_MATERIAL_CODE: Record<number, string> = {
  0: 'cardboard',
  1: 'can',
  2: 'plastic_bottle',
  3: 'plastic_wrappers',
};

let ortPromise: Promise<OrtModule> | null = null;

function loadOrt(): Promise<OrtModule> {
  if (!ortPromise) {
    ortPromise = import('onnxruntime-web').then((ort) => {
      ort.env.wasm.wasmPaths = '/ort/';
      // Single-threaded avoids the cross-origin isolation requirement for
      // SharedArrayBuffer on plain static hosting.
      ort.env.wasm.numThreads = 1;
      ort.env.logLevel = 'error';
      return ort;
    });
  }
  return ortPromise;
}

function clamp01(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function intersectionOverUnion(a: NormalizedBox, b: NormalizedBox) {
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

interface RawDetection {
  classId: number;
  materialCode: string;
  score: number;
  box: NormalizedBox;
}

function nonMaxSuppression(detections: RawDetection[]) {
  const ordered = [...detections].sort((a, b) => b.score - a.score);
  const kept: RawDetection[] = [];
  const suppressed = new Set<number>();

  for (let i = 0; i < ordered.length; i += 1) {
    if (suppressed.has(i)) continue;
    const candidate = ordered[i];
    kept.push(candidate);

    for (let j = i + 1; j < ordered.length; j += 1) {
      if (suppressed.has(j)) continue;
      if (ordered[j].classId !== candidate.classId) continue;
      if (intersectionOverUnion(candidate.box, ordered[j].box) > IOU_THRESHOLD) {
        suppressed.add(j);
      }
    }
  }

  return kept.sort((a, b) => b.score - a.score);
}

/** Parse [1, 4+classes, anchors] or [1, anchors, 4+classes] layouts. */
function parseOutput(data: Float32Array, dims: readonly number[]): RawDetection[] {
  const channels = dims[1];
  const anchors = dims[2];
  const channelFirst = channels < anchors;
  const rows = channelFirst ? channels : anchors;
  const columns = channelFirst ? anchors : channels;
  const classCount = rows - 4;
  if (classCount < 1) return [];

  const valueAt = (row: number, column: number) =>
    channelFirst ? data[row * columns + column] : data[column * rows + row];

  const detections: RawDetection[] = [];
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

    const materialCode = YOLO_TO_DB_MATERIAL_CODE[bestClass];
    if (bestClass < 0 || bestScore < MIN_CONFIDENCE || !materialCode) continue;

    const cx = valueAt(0, anchor);
    const cy = valueAt(1, anchor);
    const width = valueAt(2, anchor);
    const height = valueAt(3, anchor);

    detections.push({
      classId: bestClass,
      materialCode,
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

interface Letterbox {
  scale: number;
  padX: number;
  padY: number;
  sourceWidth: number;
  sourceHeight: number;
}

export class YoloDetector {
  private session: InferenceSession | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private context: CanvasRenderingContext2D | null = null;
  private loading: Promise<void> | null = null;
  private inputName = INPUT_NAME_FALLBACK;

  async load() {
    if (this.session) return;
    if (!this.loading) {
      this.loading = (async () => {
        const ort = await loadOrt();
        this.session = await ort.InferenceSession.create(MODEL_URL, {
          executionProviders: ['wasm'],
        });
        this.inputName = this.session.inputNames[0] || INPUT_NAME_FALLBACK;
      })().catch((error) => {
        this.loading = null;
        throw error;
      });
    }
    await this.loading;
  }

  get ready() {
    return this.session !== null;
  }

  private ensureCanvas() {
    if (!this.canvas) {
      const canvas = document.createElement('canvas');
      canvas.width = INPUT_SIZE;
      canvas.height = INPUT_SIZE;
      this.canvas = canvas;
      this.context = canvas.getContext('2d', { willReadFrequently: true });
    }
    return { canvas: this.canvas, context: this.context };
  }

  private preprocess(
    video: HTMLVideoElement,
  ): { tensorData: Float32Array; letterbox: Letterbox } | null {
    const sourceWidth = video.videoWidth;
    const sourceHeight = video.videoHeight;
    if (!sourceWidth || !sourceHeight) return null;

    const { canvas, context } = this.ensureCanvas();
    if (!canvas || !context) return null;

    const scale = Math.min(INPUT_SIZE / sourceWidth, INPUT_SIZE / sourceHeight);
    const drawWidth = Math.round(sourceWidth * scale);
    const drawHeight = Math.round(sourceHeight * scale);
    const padX = Math.floor((INPUT_SIZE - drawWidth) / 2);
    const padY = Math.floor((INPUT_SIZE - drawHeight) / 2);

    context.fillStyle = `rgb(${PAD_RGB}, ${PAD_RGB}, ${PAD_RGB})`;
    context.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
    context.drawImage(video, padX, padY, drawWidth, drawHeight);

    const { data } = context.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE);
    const plane = INPUT_SIZE * INPUT_SIZE;
    const tensorData = new Float32Array(3 * plane);

    for (let pixel = 0, source = 0; pixel < plane; pixel += 1, source += 4) {
      tensorData[pixel] = data[source] / 255;
      tensorData[plane + pixel] = data[source + 1] / 255;
      tensorData[2 * plane + pixel] = data[source + 2] / 255;
    }

    return {
      tensorData,
      letterbox: { scale, padX, padY, sourceWidth, sourceHeight },
    };
  }

  async detect(video: HTMLVideoElement): Promise<Detection[]> {
    await this.load();
    if (!this.session) return [];

    const prepared = this.preprocess(video);
    if (!prepared) return [];

    const ort = await loadOrt();
    const { tensorData, letterbox } = prepared;
    const tensor = new ort.Tensor('float32', tensorData, [1, 3, INPUT_SIZE, INPUT_SIZE]) as Tensor;

    const results = await this.session.run({ [this.inputName]: tensor });
    const output = results[this.session.outputNames[0]];
    if (!output || output.type !== 'float32' || !output.dims || output.dims.length !== 3) {
      return [];
    }

    const raw = parseOutput(
      output.data as Float32Array,
      output.dims as readonly number[],
    );

    return raw.map((item) => {
      // Map from letterboxed 640x640 space back to the full source frame.
      const toNormX = (value: number) =>
        clamp01((value - letterbox.padX) / (letterbox.sourceWidth * letterbox.scale));
      const toNormY = (value: number) =>
        clamp01((value - letterbox.padY) / (letterbox.sourceHeight * letterbox.scale));

      const bbox = {
        x1: toNormX(item.box.x1),
        y1: toNormY(item.box.y1),
        x2: toNormX(item.box.x2),
        y2: toNormY(item.box.y2),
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
  }

  dispose() {
    this.session?.release?.();
    this.session = null;
    this.loading = null;
    this.canvas = null;
    this.context = null;
  }
}
