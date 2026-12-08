'use strict';

const app    = require('./src/app');
const config = require('./src/config');
const { ensureInitialized } = require('./src/services/initialization');

async function start() {
  // Seed the default admin user before accepting traffic. A transient database
  // failure must not stop the API from booting: liveness and status can still
  // serve, and the seed retries on the next request.
  try {
    await ensureInitialized();
  } catch (error) {
    console.warn(
      '[server] Startup initialization failed; continuing without admin seed:',
      error.message,
    );
  }

  app.listen(config.port, '0.0.0.0', () => {
    console.log(`[server] Smart Trash Bin API running on port ${config.port} (${config.nodeEnv})`);
  });
}

start().catch((err) => {
  console.error('[server] Failed to start:', err);
  process.exit(1);
});
