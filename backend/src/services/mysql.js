'use strict';

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../config');

let pool = null;

function isConfigured() {
  return Boolean(config.db.host);
}

/**
 * Resolve the configured CA path. Vercel's function cwd is the project root
 * (backend/), so a relative value like `isrgrootx1.pem` works. An unreadable
 * path falls back to encrypted-but-unverified TLS instead of crashing the
 * whole function at import time.
 */
function readSslCa() {
  const configured = config.db.sslCa;
  if (!configured) return null;

  const candidates = path.isAbsolute(configured)
    ? [configured]
    : [path.resolve(process.cwd(), configured), path.resolve(__dirname, '../../', configured)];

  for (const candidate of candidates) {
    try {
      return fs.readFileSync(candidate);
    } catch {
      // Try the next candidate.
    }
  }

  console.warn(`[db] DB_SSL_CA could not be read at ${configured}; using unverified TLS.`);
  return null;
}

function getPool() {
  if (!pool && isConfigured()) {
    const ca = readSslCa();
    pool = mysql.createPool({
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
      database: config.db.database,
      dateStrings: true,
      ssl: ca
        ? { rejectUnauthorized: true, ca }
        : { rejectUnauthorized: false },
      waitForConnections: true,
      // Serverless instances each open their own pool. Keep this small so
      // horizontal scaling does not exhaust Aiven's connection allowance.
      connectionLimit: 3,
      maxIdle: 2,
      idleTimeout: 60000,
      queueLimit: 0,
    });
    console.log('[db] MySQL connection pool created');
  }
  return pool;
}

async function withTransaction(work) {
  const activePool = getPool();
  if (!activePool) {
    const error = new Error('The database is not configured.');
    error.statusCode = 503;
    error.code = 'DATABASE_UNAVAILABLE';
    throw error;
  }

  const connection = await activePool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      // The original error is more useful than a rollback failure.
    }
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = { getPool, isConfigured, withTransaction };
