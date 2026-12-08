'use strict';

require('dotenv').config();

const path = require('path');

const isVercel = process.env.VERCEL === '1' || process.env.VERCEL === 'true';
const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';

// Secrets that must always be present. Missing values are fatal so the app can
// never sign QR codes or JWTs with an empty key.
const requiredEnv = ['QR_SECRET', 'JWT_SECRET'];

for (const key of requiredEnv) {
  if (!process.env[key]) {
    console.error(`[config] Missing required environment variable: ${key}`);
    process.exit(1);
  }
}

const dbConfigured = Boolean(process.env.DB_HOST);
if (!dbConfigured && isProduction) {
  console.warn(
    '[config] DB_HOST is not set. Live MySQL endpoints will be unavailable; ' +
      'only the SQLite testing sandbox will work.',
  );
}

const corsOrigins = (process.env.CORS_ORIGIN || 'http://localhost:3000')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

// Vercel Functions have a read-only filesystem except /tmp. The testing
// sandbox is disposable by design, so keep it there when no explicit path is
// configured for a serverless/production runtime.
const defaultSqlitePath =
  isVercel || isProduction
    ? '/tmp/testing.sqlite'
    : path.join(__dirname, '../../.data/testing.sqlite');

module.exports = {
  port: parseInt(process.env.PORT || '4000', 10),
  nodeEnv,
  isProduction,
  isVercel,
  qrSecret: process.env.QR_SECRET,
  corsOrigin: corsOrigins[0],
  corsOrigins,
  jwtSecret: process.env.JWT_SECRET,
  defaultAdminUser: process.env.DEFAULT_ADMIN_USER || 'admin',
  defaultAdminPass: process.env.DEFAULT_ADMIN_PASS || 'change_me',
  sqlitePath: process.env.SQLITE_PATH || defaultSqlitePath,
  // Hosted demo mode: bypass physical actuator waits and label the result as
  // simulated. Never treat simulated hardware as a real confirmation.
  demoMode: process.env.DEMO_MODE === 'true',
  // Legacy in-process image classification. Disabled by default because the
  // hosted scanner performs inference on-device.
  visionEnabled: process.env.VISION_ENABLED === 'true',
  dbConfigured,
  db: {
    host: process.env.DB_HOST,
    port: parseInt(process.env.DB_PORT || '3306', 10),
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    sslCa: process.env.DB_SSL_CA || null,
  },
  esp32: {
    // Optional explicit device address for the diagnostic check. When unset the
    // source IP of the latest heartbeat is used instead.
    url: (process.env.ESP32_URL || '').trim() || null,
    // Optional explicit device address for rice dispensing. When unset the
    // actuator uses the most recent online heartbeat.
    binIp: (process.env.ESP32_BIN_IP || '').trim() || null,
    // A heartbeat older than this is reported offline.
    staleSeconds: parseInt(process.env.ESP32_STALE_SECONDS || '75', 10),
  },
};
