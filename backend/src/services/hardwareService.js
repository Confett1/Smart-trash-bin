'use strict';

const { resolveEsp32Target } = require('./esp32Diagnostics');

const NOTIFY_TIMEOUT_MS = 2000;
const DROP_TIMEOUT_MS = 12000;

/**
 * Optional ESP32/Arduino notification for an accepted deposit.
 *
 * The endpoint is configured with ESP32_NOTIFY_URL. When it is unset the kiosk
 * runs without hardware notification. Failures are logged and never block or
 * fail the deposit confirmation.
 */
async function notifyDepositAccepted(payload) {
  const url = (process.env.ESP32_NOTIFY_URL || '').trim();
  if (!url) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NOTIFY_TIMEOUT_MS);

  try {
    const headers = { 'Content-Type': 'application/json' };
    const secret = (process.env.ESP32_NOTIFY_SECRET || '').trim();
    if (secret) headers.Authorization = `Bearer ${secret}`;

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    return response.ok;
  } catch (error) {
    console.warn('[hardware] ESP32 notification failed:', error.message);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function triggerRecyclableDrop(payload = {}) {
  const { url } = await resolveEsp32Target();

  if (!url) {
    return {
      status: 'unavailable',
      httpStatus: null,
      url: null,
      error: 'No ESP32 address available.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DROP_TIMEOUT_MS);

  try {
    const response = await fetch(`${url}/api/drop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (response.ok) {
      return { status: 'triggered', httpStatus: response.status, url, data };
    }
    if (response.status === 409) {
      return { status: 'busy', httpStatus: response.status, url, data };
    }
    if (response.status === 503) {
      return { status: 'locked', httpStatus: response.status, url, data };
    }

    return { status: 'error', httpStatus: response.status, url, data };
  } catch (error) {
    const timedOut = error.name === 'AbortError';
    console.warn(
      '[hardware] ESP32 drop failed:',
      timedOut ? 'timeout' : error.message,
    );
    return {
      status: 'unavailable',
      httpStatus: null,
      url,
      error: timedOut ? 'Drop request timed out.' : error.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { notifyDepositAccepted, triggerRecyclableDrop };
