'use strict';

const { isConfigured } = require('./mysql');
const { seedDefaultAdmin } = require('./adminService');

/**
 * One-time (per function instance) startup work.
 *
 * The promise is cached so concurrent requests during a cold start share a
 * single initialization run. A failure clears the cache so the next request
 * can retry instead of being stuck with a rejected promise.
 */
let initPromise = null;

async function initialize() {
  if (!isConfigured()) {
    console.warn('[init] Database not configured; skipping admin seed.');
    return;
  }

  await seedDefaultAdmin();
}

function ensureInitialized() {
  if (!initPromise) {
    initPromise = initialize().catch((error) => {
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}

module.exports = { ensureInitialized };
