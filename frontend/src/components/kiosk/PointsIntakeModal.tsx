'use client';

import { useCallback, useEffect, useRef, type FormEvent } from 'react';
import { READER_ID } from '@/components/kiosk/qrCamera';
import { useQrIntake } from '@/components/kiosk/useQrIntake';
import type { IntakeStatus } from '@/components/kiosk/types';

export type PointsIntakeView = 'camera' | 'manual';

interface PointsIntakeModalProps {
  initialView: PointsIntakeView;
  sessionId: string;
  requestHeaders?: Record<string, string>;
  onLoaded: (creditedPoints: number, sessionPoints: number) => void;
  onStatusChange: (status: IntakeStatus) => void;
  onClose: () => void;
}

export function PointsIntakeModal({
  initialView,
  sessionId,
  requestHeaders,
  onLoaded,
  onStatusChange,
  onClose,
}: PointsIntakeModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<{ openScanner: () => Promise<void>; openManual: () => void } | null>(null);
  const {
    status,
    message,
    credited,
    cameras,
    cameraId,
    requesting,
    cameraHint,
    manualOpen,
    manualCode,
    setManualCode,
    busyState,
    showCamera,
    faulted,
    openScanner,
    changeCamera,
    reset,
    openManual,
    submitManual,
  } = useQrIntake({
    sessionId,
    requestHeaders,
    onLoaded,
    onStatusChange,
    initialManual: initialView === 'manual',
  });

  useEffect(() => {
    startRef.current = { openScanner, openManual };
  }, [openScanner, openManual]);

  useEffect(() => {
    // The intake starts once per modal mount; scanner generations guard restarts.
    if (initialView === 'manual') startRef.current?.openManual();
    else void startRef.current?.openScanner();
  }, [initialView]);

  useEffect(() => {
    if (initialView === 'camera') dialogRef.current?.focus();
  }, [initialView]);

  const handleCancel = useCallback(() => {
    reset();
    onClose();
  }, [onClose, reset]);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') handleCancel();
    }

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [handleCancel]);

  function handleManualSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitManual();
  }

  const streaming = showCamera && status === 'scanning';
  const frameLabel = requesting
    ? 'Starting camera'
    : status === 'unavailable'
      ? 'Camera unavailable'
      : status === 'rejected'
        ? 'Code rejected'
        : 'Camera idle';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/70 p-4 sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="intake-title"
        tabIndex={-1}
        style={{ outline: 'none' }}
        className="max-h-[calc(100dvh-2rem)] w-full max-w-xl overflow-y-auto border border-ink bg-paper outline-none"
      >
        <header className="flex items-start justify-between gap-6 border-b border-rule px-6 py-5">
          <div>
            <p className="font-data text-[10px] uppercase tracking-[0.24em] text-muted">
              Points intake
            </p>
            <h2
              id="intake-title"
              className="mt-1 font-display text-2xl font-bold tracking-[-0.01em] text-ink"
            >
              Load saved points
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="border border-rule px-2 py-1 font-data text-[9px] uppercase tracking-[0.16em] text-muted">
              Single use
            </span>
            <button
              type="button"
              onClick={handleCancel}
              aria-label="Close points intake"
              className="flex h-10 w-10 items-center justify-center border border-rule text-xl leading-none text-muted transition-colors hover:bg-zinc-50 hover:text-ink"
            >
              &times;
            </button>
          </div>
        </header>

        <div className="px-6 py-6">
          {status === 'loaded' ? (
            <div className="py-2 text-center">
              <p className="font-data text-[10px] uppercase tracking-[0.2em] text-muted">
                Code accepted
              </p>
              <p className="mt-3 font-display text-6xl font-extrabold leading-none tabular-nums text-intake">
                +{credited}
              </p>
              <p className="mt-2 font-data text-[10px] uppercase tracking-[0.16em] text-muted">
                points loaded
              </p>
              <p className="mx-auto mt-4 max-w-sm text-sm leading-relaxed text-muted">
                {message}
              </p>
              <div className="mt-6 grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => void openScanner()}
                  className="flex h-14 items-center justify-center border border-ink bg-paper px-4 font-display text-sm font-semibold text-ink transition-colors hover:bg-zinc-50"
                >
                  Scan another code
                </button>
                <button
                  type="button"
                  onClick={handleCancel}
                  className="flex h-14 items-center justify-center bg-ink px-4 font-display text-sm font-semibold text-white transition-colors hover:bg-signal"
                >
                  Done
                </button>
              </div>
            </div>
          ) : manualOpen ? (
            <div>
              <div className="flex items-center justify-between gap-4">
                <p className="font-data text-[10px] uppercase tracking-[0.2em] text-muted">
                  Enter code
                </p>
                <button
                  type="button"
                  onClick={() => void openScanner()}
                  disabled={requesting}
                  className="font-data text-[10px] uppercase tracking-[0.16em] text-muted transition-colors hover:text-ink disabled:cursor-wait disabled:opacity-50"
                >
                  Back to scanner
                </button>
              </div>

              <form onSubmit={handleManualSubmit} className="mt-4">
                <label
                  htmlFor="intake-code"
                  className="font-data text-[10px] uppercase tracking-[0.16em] text-muted"
                >
                  Points code
                </label>
                <input
                  id="intake-code"
                  value={manualCode}
                  onChange={(event) => setManualCode(event.target.value)}
                  placeholder="Enter the 8-character code"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  autoFocus
                  disabled={status === 'verifying'}
                  className="mt-2 h-14 w-full border border-rule bg-paper px-3 font-data text-base tracking-[0.12em] text-ink outline-none placeholder:text-sm placeholder:tracking-normal placeholder:text-muted focus:border-ink disabled:bg-zinc-50 disabled:text-muted"
                />
                <button
                  type="submit"
                  disabled={!manualCode.trim() || busyState}
                  className="mt-3 flex h-14 w-full items-center justify-center bg-ink px-4 font-display text-sm font-semibold text-white transition-colors hover:bg-signal disabled:cursor-not-allowed disabled:bg-zinc-300 disabled:text-zinc-600"
                >
                  {status === 'verifying' ? 'Checking code' : 'Load code'}
                </button>
              </form>

              {faulted ? (
                <p
                  role="alert"
                  className="mt-4 border-l-2 border-fault pl-3 text-sm leading-relaxed text-fault"
                >
                  {message}
                </p>
              ) : (
                <p className="mt-4 text-xs leading-relaxed text-muted">
                  The code sits under the QR image on your points claim. It works once.
                </p>
              )}
            </div>
          ) : (
            <div>
              <div className="relative h-64 w-full overflow-hidden border border-ink bg-ink sm:h-72">
                <div id={READER_ID} className="h-full w-full" />

                {streaming && (
                  <span
                    aria-hidden
                    className="scan-sweep pointer-events-none absolute inset-x-0 h-[2px] bg-caution"
                  />
                )}

                <span aria-hidden className="pointer-events-none absolute left-2 top-2 h-4 w-4 border-l-2 border-t-2 border-white/80" />
                <span aria-hidden className="pointer-events-none absolute right-2 top-2 h-4 w-4 border-r-2 border-t-2 border-white/80" />
                <span aria-hidden className="pointer-events-none absolute bottom-2 left-2 h-4 w-4 border-b-2 border-l-2 border-white/80" />
                <span aria-hidden className="pointer-events-none absolute bottom-2 right-2 h-4 w-4 border-b-2 border-r-2 border-white/80" />

                {!streaming && (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ink/85 px-6 text-center">
                    <svg
                      viewBox="0 0 24 24"
                      className="h-7 w-7 text-white/35"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                    >
                      <rect x="3" y="3" width="6" height="6" />
                      <rect x="15" y="3" width="6" height="6" />
                      <rect x="3" y="15" width="6" height="6" />
                      <path d="M15 15h2v2h-2zM19 19h2v2h-2zM15 21h2M21 15v2" />
                    </svg>
                    <p className="font-data text-[10px] uppercase tracking-[0.2em] text-white/50">
                      {frameLabel}
                    </p>
                  </div>
                )}
              </div>

              {cameras.length > 0 && (
                <label className="mt-4 block">
                  <span className="font-data text-[10px] uppercase tracking-[0.16em] text-muted">
                    Camera
                  </span>
                  <select
                    value={cameraId}
                    onChange={(event) => void changeCamera(event.target.value)}
                    disabled={requesting}
                    className="mt-2 h-12 w-full border border-rule bg-paper px-3 font-data text-xs text-ink outline-none focus:border-ink disabled:text-muted"
                  >
                    {cameras.map((camera, index) => (
                      <option key={camera.id} value={camera.id}>
                        {camera.label || `Camera ${index + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <p
                role={faulted ? 'alert' : 'status'}
                className={`mt-4 text-sm leading-relaxed ${
                  faulted ? 'border-l-2 border-fault pl-3 text-fault' : 'text-muted'
                }`}
              >
                {message || cameraHint || 'Hold the saved code inside the frame.'}
              </p>

              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={openManual}
                  className="flex h-14 items-center justify-center bg-ink px-4 font-display text-sm font-semibold text-white transition-colors hover:bg-signal"
                >
                  Enter code instead
                </button>
                <button
                  type="button"
                  onClick={handleCancel}
                  className="flex h-14 items-center justify-center border border-rule bg-paper px-4 font-display text-sm font-semibold text-ink transition-colors hover:bg-zinc-50"
                >
                  Cancel scan
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
