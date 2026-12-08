'use strict';

const { errorResponse } = require('./response');

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Validate the kiosk session id format.
 * Middleware for /api/session/* routes.
 *
 * Session lifecycle is handled by the store: an existing session keeps its
 * points and ledger until the kiosk ends it or creates a new session id.
 */
function validateKioskSession(req, res, next) {
  const sessionId = req.params.sessionId || req.body?.session_id;

  if (!sessionId || typeof sessionId !== 'string') {
    return errorResponse(res, 400, 'MISSING_SESSION', 'session_id is required.');
  }

  if (!SESSION_ID_PATTERN.test(sessionId)) {
    return errorResponse(res, 422, 'INVALID_SESSION', 'session_id format is invalid.');
  }

  // Attach validated session_id to request for route handlers
  req.kioskSessionId = sessionId;
  
  // Session timeout logic will be handled in the store layer
  // The route handlers will call ensureSession which checks last_seen_at
  next();
}

module.exports = {
  validateKioskSession,
  SESSION_ID_PATTERN,
};
