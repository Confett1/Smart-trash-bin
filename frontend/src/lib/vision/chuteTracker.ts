'use client';

import type { Detection, NormalizedBox } from './yoloDetector';

/**
 * Client-side chute tracker.
 *
 * Ported from the backend tracker so stability detection and item grouping run
 * on the scanner device. A track only becomes "ready" once its detected item
 * has stayed still for the required window across several frames.
 */

export interface TrackSnapshot {
  id: string;
  materialCode: string;
  confidence: number;
  bbox: NormalizedBox;
  center: { x: number; y: number };
  firstSeenAt: number;
  lastMovedAt: number;
  lastSeenAt: number;
  seenFrames: number;
  counted: boolean;
  countedAt: number | null;
  stillDurationMs: number;
  ready: boolean;
}

export interface ReadyGroup {
  materialCode: string;
  quantity: number;
  trackIds: string[];
}

const MOVEMENT_THRESHOLD = 0.04;
const BBOX_CHANGE_THRESHOLD = 0.04;
const IOU_RESET_THRESHOLD = 0.5;
export const STILL_REQUIRED_MS = 3000;
const MIN_SEEN_FRAMES = 3;
const MATCH_DISTANCE = 0.15;
const MATCH_IOU = 0.3;
const TRACK_TTL_MS = 2500;
const COUNTED_TTL_MS = 2000;
const READY_GRACE_MS = 800;

interface Track {
  id: string;
  materialCode: string;
  confidence: number;
  bbox: NormalizedBox;
  center: { x: number; y: number };
  anchorCenter: { x: number; y: number };
  anchorBbox: NormalizedBox;
  firstSeenAt: number;
  lastMovedAt: number;
  lastSeenAt: number;
  seenFrames: number;
  counted: boolean;
  countedAt: number | null;
}

function clamp01(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function normalizeDetection(detection: Detection): Detection | null {
  if (!detection || typeof detection.materialCode !== 'string') return null;
  const { bbox, center, confidence } = detection;
  if (
    !bbox ||
    !Number.isFinite(bbox.x1) ||
    !Number.isFinite(bbox.y1) ||
    !Number.isFinite(bbox.x2) ||
    !Number.isFinite(bbox.y2) ||
    !center ||
    !Number.isFinite(center.x) ||
    !Number.isFinite(center.y)
  ) {
    return null;
  }

  const x1 = clamp01(Math.min(bbox.x1, bbox.x2));
  const y1 = clamp01(Math.min(bbox.y1, bbox.y2));
  const x2 = clamp01(Math.max(bbox.x1, bbox.x2));
  const y2 = clamp01(Math.max(bbox.y1, bbox.y2));

  return {
    materialCode: detection.materialCode,
    confidence: Number.isFinite(confidence) ? clamp01(confidence) : 0,
    bbox: { x1, y1, x2, y2 },
    center: { x: clamp01(center.x), y: clamp01(center.y) },
  };
}

function bboxWidth(bbox: NormalizedBox) {
  return Math.max(0, bbox.x2 - bbox.x1);
}

function bboxHeight(bbox: NormalizedBox) {
  return Math.max(0, bbox.y2 - bbox.y1);
}

function bboxIoU(a: NormalizedBox, b: NormalizedBox) {
  const x1 = Math.max(a.x1, b.x1);
  const y1 = Math.max(a.y1, b.y1);
  const x2 = Math.min(a.x2, b.x2);
  const y2 = Math.min(a.y2, b.y2);
  const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (intersection <= 0) return 0;

  const areaA = bboxWidth(a) * bboxHeight(a);
  const areaB = bboxWidth(b) * bboxHeight(b);
  const union = areaA + areaB - intersection;
  return union <= 0 ? 0 : intersection / union;
}

function centerDistance(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function newId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `track-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createTrack(detection: Detection, now: number): Track {
  return {
    id: newId(),
    materialCode: detection.materialCode,
    confidence: detection.confidence,
    bbox: { ...detection.bbox },
    center: { ...detection.center },
    anchorCenter: { ...detection.center },
    anchorBbox: { ...detection.bbox },
    firstSeenAt: now,
    lastMovedAt: now,
    lastSeenAt: now,
    seenFrames: 1,
    counted: false,
    countedAt: null,
  };
}

function applyDetection(track: Track, detection: Detection, now: number) {
  const dx = Math.abs(detection.center.x - track.anchorCenter.x);
  const dy = Math.abs(detection.center.y - track.anchorCenter.y);
  const dw = Math.abs(bboxWidth(detection.bbox) - bboxWidth(track.anchorBbox));
  const dh = Math.abs(bboxHeight(detection.bbox) - bboxHeight(track.anchorBbox));
  const moved =
    Math.max(dx, dy) >= MOVEMENT_THRESHOLD ||
    Math.max(dw, dh) >= BBOX_CHANGE_THRESHOLD ||
    bboxIoU(track.anchorBbox, detection.bbox) < IOU_RESET_THRESHOLD;

  track.confidence = detection.confidence;
  track.bbox = { ...detection.bbox };
  track.center = { ...detection.center };
  track.lastSeenAt = now;
  track.seenFrames += 1;

  if (moved) {
    track.lastMovedAt = now;
    track.anchorCenter = { ...detection.center };
    track.anchorBbox = { ...detection.bbox };
  }
}

function snapshotTrack(track: Track, now: number): TrackSnapshot {
  const stillDurationMs = Math.max(0, now - track.lastMovedAt);
  return {
    id: track.id,
    materialCode: track.materialCode,
    confidence: track.confidence,
    bbox: { ...track.bbox },
    center: { ...track.center },
    firstSeenAt: track.firstSeenAt,
    lastMovedAt: track.lastMovedAt,
    lastSeenAt: track.lastSeenAt,
    seenFrames: track.seenFrames,
    counted: track.counted,
    countedAt: track.countedAt,
    stillDurationMs,
    ready:
      !track.counted &&
      track.seenFrames >= MIN_SEEN_FRAMES &&
      stillDurationMs >= STILL_REQUIRED_MS &&
      now - track.lastSeenAt < 1,
  };
}

export class ChuteTracker {
  private tracks = new Map<string, Track>();

  update(
    detections: Detection[] = [],
    now = Date.now(),
  ): { tracks: TrackSnapshot[]; readyItems: TrackSnapshot[] } {
    for (const [id, track] of this.tracks) {
      const ttl = track.counted ? COUNTED_TTL_MS : TRACK_TTL_MS;
      if (now - track.lastSeenAt > ttl) this.tracks.delete(id);
    }

    const usedIds = new Set<string>();

    for (const raw of detections) {
      const detection = normalizeDetection(raw);
      if (!detection) continue;

      let match: Track | null = null;
      let bestDistance = Infinity;
      for (const track of this.tracks.values()) {
        if (usedIds.has(track.id)) continue;
        if (track.materialCode !== detection.materialCode) continue;

        const distance = centerDistance(track.center, detection.center);
        const overlap = bboxIoU(track.bbox, detection.bbox);
        if (distance > MATCH_DISTANCE && overlap < MATCH_IOU) continue;
        if (distance < bestDistance) {
          match = track;
          bestDistance = distance;
        }
      }

      if (match) {
        applyDetection(match, detection, now);
        usedIds.add(match.id);
      } else {
        const track = createTrack(detection, now);
        this.tracks.set(track.id, track);
        usedIds.add(track.id);
      }
    }

    const snapshots = [...this.tracks.values()]
      .filter((track) => track.counted || now - track.lastSeenAt <= READY_GRACE_MS)
      .map((track) => snapshotTrack(track, now));
    const readyItems = snapshots.filter((track) => track.ready);

    return { tracks: snapshots, readyItems };
  }

  markCounted(id: string, now = Date.now()) {
    const track = this.tracks.get(id);
    if (!track) return false;
    track.counted = true;
    track.countedAt = now;
    return true;
  }

  unmarkCounted(id: string) {
    const track = this.tracks.get(id);
    if (!track) return false;
    track.counted = false;
    track.countedAt = null;
    return true;
  }

  reset() {
    this.tracks.clear();
  }

  groupReadyItems(readyItems: TrackSnapshot[] = []): ReadyGroup[] {
    const groups = new Map<string, ReadyGroup>();

    for (const item of readyItems) {
      let group = groups.get(item.materialCode);
      if (!group) {
        group = { materialCode: item.materialCode, quantity: 0, trackIds: [] };
        groups.set(item.materialCode, group);
      }
      group.quantity += 1;
      group.trackIds.push(item.id);
    }

    return [...groups.values()];
  }
}
