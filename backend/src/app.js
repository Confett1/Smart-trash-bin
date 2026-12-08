'use strict';

const express  = require('express');
const cors     = require('cors');
const helmet   = require('helmet');
const morgan   = require('morgan');
const config   = require('./config');

const depositRouter = require('./routes/deposit');
const qrRouter      = require('./routes/qr');
const sessionRouter = require('./routes/session');
const statusRouter  = require('./routes/status');
const adminRouter   = require('./routes/admin');
const kioskRouter   = require('./routes/kiosk');
const iotRouter     = require('./routes/iot');
const { errorHandler } = require('./middleware/errorHandler');
const { privilegeContext } = require('./middleware/privilegeContext');
const { ensureInitialized } = require('./services/initialization');

const app = express();

// Local-network kiosk testing: development builds accept loopback and private
// LAN origins so a tablet can reach the API by IP. Production stays on the
// explicit CORS_ORIGIN list.
const PRIVATE_HOST_PATTERN =
  /^(localhost|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|\[::1\])$/;

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (config.corsOrigins.includes(origin)) return true;
  if (config.nodeEnv === 'production') return false;

  try {
    return PRIVATE_HOST_PATTERN.test(new URL(origin).hostname);
  } catch {
    return false;
  }
}

// ── Security & parsing ────────────────────────────────────────────────────────
app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      callback(null, isAllowedOrigin(origin));
    },
  }),
);
// JSON bodies are small now that the scanner posts results, not frames. Keep a
// larger limit only when the legacy in-process classifier is explicitly enabled.
app.use(express.json({ limit: config.visionEnabled ? '8mb' : '1mb' }));

// ── Request logging (dev only) ────────────────────────────────────────────────
if (config.nodeEnv !== 'production') {
  app.use(morgan('dev'));
}

// ── Privilege routing (live MySQL vs. admin testing SQLite) ───────────────────
app.use('/api', privilegeContext);

// ── Lazy startup initialization ──────────────────────────────────────────────
// Serverless functions have no long-lived startup hook, so seed the admin user
// on the first request instead. The promise is cached per instance. A seed
// failure (e.g. a transient DB outage) must not take down liveness or status
// reads, so it is logged and retried on the next request instead.
app.use('/api', async (req, res, next) => {
  try {
    await ensureInitialized();
  } catch (error) {
    console.warn(
      '[init] Startup initialization failed; continuing without admin seed:',
      error.message,
    );
  }
  next();
});

// ── Routes ────────────────────────────────────────────────────────────────────
app.use('/api/deposit', depositRouter);
app.use('/api/qr',      qrRouter);
app.use('/api/session', sessionRouter);
app.use('/api/status',  statusRouter);
app.use('/api/admin',   adminRouter);
app.use('/api/kiosk',   kioskRouter);
app.use('/api/iot',     iotRouter);

// ── 404 fallthrough ───────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Route not found.' } });
});

// ── Central error handler ─────────────────────────────────────────────────────
app.use(errorHandler);

module.exports = app;
