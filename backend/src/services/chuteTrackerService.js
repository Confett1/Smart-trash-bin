'use strict';

const { randomUUID } = require('crypto');

const MOVEMENT_THRESHOLD = 0.04;
const BBOX_CHANGE_THRESHOLD = 0.04;
const IOU_RESET_THRESHOLD = 0.5;
const STILL_REQUIRED_MS = 3000;
const MIN_SEEN_FRAMES = 3;
const MATCH_DISTANCE = 0.15;
const MATCH_IOU = 0.3;
const TRACK_TTL_MS = 2500;
const COUNTED_TTL_MS = 2000;
const READY_GRACE_MS = 800;

const tracks = new Map();

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function normalizeDetection(detection) {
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

function bboxWidth(bbox) {
  return Math.max(0, bbox.x2 - bbox.x1);
}

function bboxHeight(bbox) {
  return Math.max(0, bbox.y2 - bbox.y1);
}

function bboxIoU(a, b) {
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

function centerDistance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function createTrack(detection, now) {
  return {
    id: randomUUID(),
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

function findMatch(detection, usedIds) {
  let best = null;
  let bestDistance = Infinity;

  for (const track of tracks.values()) {
    if (usedIds.has(track.id)) continue;
    if (track.materialCode !== detection.materialCode) continue;

    const distance = centerDistance(track.center, detection.center);
    const overlap = bboxIoU(track.bbox, detection.bbox);
    if (distance > MATCH_DISTANCE && overlap < MATCH_IOU) continue;

    if (distance < bestDistance) {
      best = track;
      bestDistance = distance;
    }
  }

  return best;
}

function applyDetection(track, detection, now) {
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

function snapshotTrack(track, now) {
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

function updateTracks(detections = [], now = Date.now()) {
  for (const [id, track] of tracks) {
    const ttl = track.counted ? COUNTED_TTL_MS : TRACK_TTL_MS;
    if (now - track.lastSeenAt > ttl) tracks.delete(id);
  }

  const usedIds = new Set();

  for (const raw of detections) {
    const detection = normalizeDetection(raw);
    if (!detection) continue;

    const match = findMatch(detection, usedIds);
    if (match) {
      applyDetection(match, detection, now);
      usedIds.add(match.id);
    } else {
      const track = createTrack(detection, now);
      tracks.set(track.id, track);
      usedIds.add(track.id);
    }
  }

  const snapshots = [...tracks.values()]
    .filter((track) => track.counted || now - track.lastSeenAt <= READY_GRACE_MS)
    .map((track) => snapshotTrack(track, now));
  const readyItems = snapshots.filter((track) => track.ready);

  return { tracks: snapshots, readyItems };
}

function markCounted(id, now = Date.now()) {
  const track = tracks.get(id);
  if (!track) return false;
  track.counted = true;
  track.countedAt = now;
  return true;
}

function unmarkCounted(id) {
  const track = tracks.get(id);
  if (!track) return false;
  track.counted = false;
  track.countedAt = null;
  return true;
}

function resetTracks() {
  tracks.clear();
}

function groupReadyItems(readyItems = []) {
  const groups = new Map();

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

module.exports = {
  MOVEMENT_THRESHOLD,
  STILL_REQUIRED_MS,
  MIN_SEEN_FRAMES,
  updateTracks,
  markCounted,
  unmarkCounted,
  resetTracks,
  groupReadyItems,
};
