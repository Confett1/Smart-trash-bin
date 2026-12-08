'use strict';

const { getPool } = require('./mysql');
const { ACCEPTED_MATERIALS } = require('../config/rules');

const CACHE_TTL_MS = 60 * 1000;

/**
 * Legacy categories that must never appear as active intake options, even if a
 * stale row still carries is_active = 1 in the database. The migration also
 * sets is_active = 0, but this guard keeps the live kiosk and admin lists clean
 * regardless of migration state.
 */
const DEACTIVATED_MATERIAL_CODES = new Set(['plastic_waste']);

let cache = null;
let cachedAt = 0;

function fallbackMaterials() {
  return Object.fromEntries(
    Object.entries(ACCEPTED_MATERIALS).filter(
      ([code]) => !DEACTIVATED_MATERIAL_CODES.has(code),
    ),
  );
}

/**
 * Reference data always comes from the live database, including while the
 * testing sandbox is active, so simulations use production point values.
 */
async function getAcceptedMaterials() {
  const now = Date.now();
  if (cache && now - cachedAt < CACHE_TTL_MS) return cache;

  const pool = getPool();
  if (!pool) return fallbackMaterials();

  try {
    const [rows] = await pool.query(
      'SELECT code, label, points FROM accepted_materials WHERE is_active = 1',
    );

    const materials = {};
    for (const row of rows) {
      if (DEACTIVATED_MATERIAL_CODES.has(row.code)) continue;
      materials[row.code] = { label: row.label, points: row.points };
    }

    cache = Object.keys(materials).length > 0 ? materials : fallbackMaterials();
    cachedAt = now;
    return cache;
  } catch (error) {
    console.error('[materials] Falling back to local rules:', error.message);
    return fallbackMaterials();
  }
}

async function findAcceptedMaterial(type) {
  const materials = await getAcceptedMaterials();
  const code = typeof type === 'string' ? type.toLowerCase() : '';
  return materials[code] ? { type: code, ...materials[code] } : null;
}

async function updateMaterialPoints(code, points) {
  const pool = getPool();
  if (!pool) {
    const error = new Error('Materials are temporarily unavailable.');
    error.statusCode = 503;
    error.code = 'MATERIALS_UNAVAILABLE';
    throw error;
  }

  const normalizedCode = typeof code === 'string' ? code.trim().toLowerCase() : '';
  const [result] = await pool.query(
    `UPDATE accepted_materials
        SET points = ?, updated_at = CURRENT_TIMESTAMP(3)
      WHERE code = ? AND is_active = 1`,
    [points, normalizedCode],
  );

  if (result.affectedRows === 0) {
    const error = new Error(`Material "${normalizedCode}" was not found.`);
    error.statusCode = 404;
    error.code = 'MATERIAL_NOT_FOUND';
    throw error;
  }

  cache = null;
  cachedAt = 0;
  return getAcceptedMaterials();
}

module.exports = { getAcceptedMaterials, findAcceptedMaterial, updateMaterialPoints };
