# 2026-12-07 — Wire rice redemption to the ESP32 actuator

## Summary

- `POST /api/session/dispense` now calls the ESP32 `/api/dispense` endpoint after
  the MySQL/SQLite dispense transaction commits.
- The backend resolves the ESP32 from `ESP32_BIN_IP` or the most recent online
  heartbeat, using an in-memory per-device registry.
- Testing mode (`X-Testing-Mode: true` + admin token) and duplicate
  `request_id` retries never call physical hardware.
- A failed or offline actuator does not roll back the confirmed dispense. The
  route still returns HTTP 200 with the DB record and an `actuator` result.
- The kiosk now allows 60 seconds for a live dispense and shows a recovery
  message when the machine does not confirm the dispense.

## Backend changes

### `backend/src/services/hardwareStatusService.js`

- Extended ESP32 memory state with `ip`, `status`, and `lastSeenAt`.
- Added an in-memory registry keyed by MAC address (IP before a MAC arrives).
- Added `getActiveEsp32Bin()`, which returns the most recent device inside the
  120-second online window, or `null`.
- `getEsp32Details()` now includes the memory fallback `ip` and `status`.

### `backend/src/routes/iot.js`

- Heartbeat IP resolution now prefers `body.ip`, then `req.ip`, then
  `req.socket.remoteAddress`.
- `::ffff:` is stripped and the result must be a valid IPv4 address.
- The resolved IP and reported status are passed to the in-memory registry as
  well as the durable `hardware_status` row.

### `backend/src/services/actuatorService.js` (new)

- `triggerRiceDispense({ quantity, packSize = '1/4', timeoutMs = 25000 })`.
- Target order: `ESP32_BIN_IP`, then `getActiveEsp32Bin()?.ip`.
- Returns `{ triggered: false, error: 'BIN_OFFLINE_NO_IP' }` when no target is
  available, without throwing.
- Calls `POST http://<target>/api/dispense?packs=<n>&size=<1%2F4>`.
- Timeout is `max(timeoutMs, quantity * 4500 + 2000)` so a 10-pack request gets
  roughly 47 seconds, covering the firmware's ~3.5 s per pack plus spacing.
- Success returns `{ triggered, dispensedPacks, status }`; non-OK responses,
  timeouts, and network errors return `{ triggered: false, error }`.

### `backend/src/config/index.js` and `backend/.env.example`

- Added optional `ESP32_BIN_IP` for rice dispensing. The existing `ESP32_URL`
  remains in use for diagnostics and the recyclable-drop check.

### `backend/src/services/backends/mysqlStore.js` and `sqliteStore.js`

- `dispenseRice()` now returns `duplicate: true` for an existing confirmed
  `request_id` and `duplicate: false` for a newly inserted dispense.
- The duplicate path returns the original pack size.

### `backend/src/routes/session.js`

- Kept all existing validation, pricing lookup, and atomic dispense behavior.
- After a successful dispense:
  - `X-Testing-Mode: true` → `actuator: { triggered: false, reason: 'TESTING_MODE' }`.
  - Duplicate `request_id` → `actuator: { triggered: false, reason: 'ALREADY_DISPENSED' }`.
  - Live first attempt → awaits `triggerRiceDispense({ quantity, packSize })`.
- The response is the standard dispense payload with an added `actuator` field.

## Firmware changes

### `arduino code/server/server.ino`

- Heartbeats now include `doc["ip"] = WiFi.localIP().toString();`, so the backend
  can discover the ESP32 address even when a proxy hides the source IP.

## Frontend changes

### `frontend/src/lib/api.ts`

- `api()` accepts an optional third `timeoutMs` argument. Existing callers keep
  the 15-second default.

### `frontend/src/components/modals/RedeemModal.tsx`

- Added an optional `actuator` field to `DispenseResult`.
- Dispense requests now use a 60-second timeout.
- If the DB dispense succeeded but the actuator did not trigger, the modal keeps
  the points/stock update and shows an operator-recovery message instead of
  closing as a success.
- `TESTING_MODE` and `ALREADY_DISPENSED` are treated as successful/replayed
  outcomes, not hardware failures.

### `frontend/src/components/kiosk/KioskInterface.tsx`

- `handleDispensed` refreshes points and inventory but suppresses the success
  toast when the actuator failed.

## Verification

- `node --check` passed for all modified backend files.
- `cd frontend && npm run lint` passed.
- `cd frontend && npx tsc --noEmit` passed.
- `cd frontend && npm run build` is currently blocked by a pre-existing
  Turbopack/`next/font/google` resolution error
  (`Can't resolve '@vercel/turbopack-next/internal/font/google/font'`), unrelated
  to this change.

## Operational notes

- The DB commit is the source of truth. If the ESP32 is unreachable, the row in
  `rice_dispenses` stays `confirmed` and points/stock remain deducted; the
  kiosk is told to contact an operator.
- Retrying the same `request_id` returns the original confirmation with
  `ALREADY_DISPENSED` and does not call the actuator again.
- Actuator results are reported in the response but are not persisted yet. A
  future schema addition could record actuator status and allow a hardware
  retry after a failed first attempt.
- Heartbeat `body.ip` is trusted from the LAN device; format validation is
  applied, but heartbeat authentication remains a known gap.
- `ESP32_BIN_IP` is scoped to dispensing; `ESP32_URL` remains the diagnostic and
  drop target.
- `arduino code/server/server.ino` still contains plaintext Wi-Fi and backend
  credentials. The heartbeat IP change is present in the working tree but the
  sketch was not committed until those values move to a gitignored secrets file.
