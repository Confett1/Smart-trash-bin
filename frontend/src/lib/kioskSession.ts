export const KIOSK_SESSION_KEY = 'kiosk_session_id';
export const KIOSK_ACTIVITY_KEY = 'kiosk_last_activity_at';
export const KIOSK_IDLE_TIMEOUT_MS = 2 * 60 * 1000;

const ACTIVITY_WRITE_INTERVAL_MS = 1000;

let lastActivityWriteAt = 0;
let resolvedSessionId: string | null = null;

export function createKioskSessionId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function readNavigationType() {
  if (typeof performance === 'undefined') return 'navigate';
  const [entry] = performance.getEntriesByType(
    'navigation',
  ) as PerformanceNavigationTiming[];
  return entry?.type ?? 'navigate';
}

function readLastActivity() {
  const raw = window.sessionStorage.getItem(KIOSK_ACTIVITY_KEY);
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** Persist user activity, throttled so pointer movement stays inexpensive. */
export function markKioskActivity(now = Date.now()) {
  if (typeof window === 'undefined') return;
  if (now - lastActivityWriteAt < ACTIVITY_WRITE_INTERVAL_MS) return;
  lastActivityWriteAt = now;
  window.sessionStorage.setItem(KIOSK_ACTIVITY_KEY, String(now));
}

export function clearKioskSession() {
  if (typeof window === 'undefined') return;
  lastActivityWriteAt = 0;
  resolvedSessionId = null;
  window.sessionStorage.removeItem(KIOSK_SESSION_KEY);
  window.sessionStorage.removeItem(KIOSK_ACTIVITY_KEY);
}

/**
 * Resolve the live kiosk session.
 *
 * A refresh keeps the current session only while the user was recently active.
 * Any other navigation starts a new session so the next person does not inherit
 * the previous user's points or ledger.
 */
export function resolveKioskSessionId() {
  // Keep the resolution idempotent across React effect re-runs in one document.
  if (resolvedSessionId) {
    markKioskActivity();
    return resolvedSessionId;
  }

  const existing = window.sessionStorage.getItem(KIOSK_SESSION_KEY);
  const lastActivity = readLastActivity();
  const isRefresh = readNavigationType() === 'reload';
  const isRecent =
    lastActivity !== null && Date.now() - lastActivity < KIOSK_IDLE_TIMEOUT_MS;

  if (existing && isRefresh && isRecent) {
    resolvedSessionId = existing;
    markKioskActivity();
    return existing;
  }

  const id = createKioskSessionId();
  resolvedSessionId = id;
  window.sessionStorage.setItem(KIOSK_SESSION_KEY, id);
  markKioskActivity();
  return id;
}
