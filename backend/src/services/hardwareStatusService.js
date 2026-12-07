'use strict';

/**
 * In-memory hardware telemetry state.
 *
 * The dedicated chute scanner phone pings a heartbeat while its camera stream
 * is live, and the ESP32 (once flashed) will push ultrasonic bin readings here.
 * Both are process-local and reset on restart, which is acceptable for live
 * status: a fresh boot honestly reports "unknown" until a device checks in.
 */

const CAMERA_ONLINE_WINDOW_MS = 12 * 1000;
const ESP32_ONLINE_WINDOW_MS = 120 * 1000;
const BIN_NEAR_FULL_THRESHOLD = 70;
const BIN_FULL_THRESHOLD = 85;

let lastCameraHeartbeat = null;

let esp32 = {
  lastHeartbeat: null,
  lastSeenAt: null,
  mac: null,
  ip: null,
  status: null,
  unoLinked: null,
};

// Most recent heartbeat per device, keyed by MAC (or IP before a MAC arrives).
// The actuator resolves the bin from this registry when no explicit IP is set.
const esp32Registry = new Map();

let binFill = {
  percentage: 0,
  is_full: false,
  status_label: 'NOT FULL',
  updated_at: null,
};

function recordCameraHeartbeat() {
  lastCameraHeartbeat = Date.now();
}

/**
 * ONLINE while a heartbeat arrived within the last 12 seconds, OFFLINE once a
 * previously seen scanner goes quiet, and UNKNOWN before the first heartbeat
 * since boot.
 */
function getCameraStatus() {
  if (lastCameraHeartbeat === null) return 'unknown';
  return Date.now() - lastCameraHeartbeat < CAMERA_ONLINE_WINDOW_MS
    ? 'online'
    : 'offline';
}

/**
 * Record an ESP32 heartbeat. The firmware pushes one every 60 seconds, so the
 * online window is doubled to tolerate a missed beat before flapping offline.
 */
function recordEsp32Heartbeat({ macAddress, ip, status, unoLinked } = {}) {
  const now = Date.now();
  esp32.lastHeartbeat = now;
  esp32.lastSeenAt = now;

  if (typeof macAddress === 'string' && macAddress.trim()) {
    esp32.mac = macAddress.trim();
  }
  if (typeof ip === 'string' && ip.trim()) {
    esp32.ip = ip.trim();
  }
  if (typeof status === 'string' && status.trim()) {
    esp32.status = status.trim();
  }
  if (typeof unoLinked === 'boolean') {
    esp32.unoLinked = unoLinked;
  }

  // Drop stale devices so the registry only holds bins that can still be
  // reached, then upsert this heartbeat under the device's MAC when known.
  for (const [key, entry] of esp32Registry) {
    if (now - entry.lastSeenAt > ESP32_ONLINE_WINDOW_MS) {
      esp32Registry.delete(key);
    }
  }

  const key = esp32.mac || esp32.ip || 'unknown';
  if (esp32.mac && esp32.ip && key !== esp32.ip) {
    esp32Registry.delete(esp32.ip);
  }

  esp32Registry.set(key, {
    macAddress: esp32.mac,
    ip: esp32.ip,
    status: esp32.status,
    unoLinked: esp32.unoLinked,
    lastSeenAt: now,
  });
}

/**
 * Most recently seen ESP32 inside the online window, or null when no bin has
 * checked in recently. Used by the actuator when ESP32_BIN_IP is unset.
 */
function getActiveEsp32Bin() {
  const now = Date.now();
  let latest = null;

  for (const entry of esp32Registry.values()) {
    if (!entry.ip) continue;
    if (now - entry.lastSeenAt > ESP32_ONLINE_WINDOW_MS) continue;
    if (!latest || entry.lastSeenAt > latest.lastSeenAt) {
      latest = entry;
    }
  }

  return latest ? { ...latest } : null;
}

/**
 * ONLINE while a heartbeat arrived within the last 120 seconds, OFFLINE once a
 * previously seen ESP32 goes quiet, and UNKNOWN before the first heartbeat.
 */
function getEsp32Status() {
  if (esp32.lastHeartbeat === null) return 'unknown';
  return Date.now() - esp32.lastHeartbeat < ESP32_ONLINE_WINDOW_MS
    ? 'online'
    : 'offline';
}

function getEsp32Details() {
  return {
    mac: esp32.mac,
    ip: esp32.ip,
    status: esp32.status,
    uno_linked: esp32.unoLinked,
  };
}

function normalizePercentage(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.min(100, Math.max(0, numeric));
}

function deriveBinStatus(percentage, isFull) {
  if (isFull === true || percentage >= BIN_FULL_THRESHOLD) {
    return { is_full: true, status_label: 'FULL' };
  }
  if (percentage >= BIN_NEAR_FULL_THRESHOLD) {
    return { is_full: false, status_label: 'NEAR FULL' };
  }
  return { is_full: false, status_label: 'NOT FULL' };
}

/**
 * Record a bin fill reading from the ultrasonic sensor. Returns the updated
 * snapshot, or null when the percentage is not a finite number.
 */
function recordBinFill({ fillPercentage, isFull } = {}) {
  const percentage = normalizePercentage(fillPercentage);
  if (percentage === null) return null;

  const { is_full, status_label } = deriveBinStatus(percentage, isFull);
  binFill = {
    percentage,
    is_full,
    status_label,
    updated_at: new Date().toISOString(),
  };
  return getBinFill();
}

function getBinFill() {
  return { ...binFill };
}

module.exports = {
  recordCameraHeartbeat,
  getCameraStatus,
  recordEsp32Heartbeat,
  getEsp32Status,
  getEsp32Details,
  getActiveEsp32Bin,
  recordBinFill,
  getBinFill,
};
