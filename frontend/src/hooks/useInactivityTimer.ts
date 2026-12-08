'use client';

import { useEffect } from 'react';

export function useInactivityTimer({
  enabled,
  timeoutMs,
  onTimeout,
  onActivity,
}: {
  enabled: boolean;
  timeoutMs: number;
  onTimeout: () => void;
  onActivity?: () => void;
}) {
  useEffect(() => {
    if (!enabled) return;

    onActivity?.();
    let timer = window.setTimeout(onTimeout, timeoutMs);
    const reset = () => {
      onActivity?.();
      window.clearTimeout(timer);
      timer = window.setTimeout(onTimeout, timeoutMs);
    };
    const events = ['touchstart', 'mousemove', 'keydown', 'click', 'kiosk:deposit'];
    events.forEach((event) => window.addEventListener(event, reset, { passive: true }));

    return () => {
      window.clearTimeout(timer);
      events.forEach((event) => window.removeEventListener(event, reset));
    };
  }, [enabled, onActivity, onTimeout, timeoutMs]);
}
