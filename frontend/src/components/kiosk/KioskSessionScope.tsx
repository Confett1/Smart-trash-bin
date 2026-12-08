'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { clearKioskSession } from '@/lib/kioskSession';

/**
 * Leaving the kiosk route ends the live session so returning later always
 * starts fresh. The admin sandbox session uses a separate key and is untouched.
 */
export function KioskSessionScope() {
  const pathname = usePathname();

  useEffect(() => {
    if (pathname && !pathname.startsWith('/kiosk')) {
      clearKioskSession();
    }
  }, [pathname]);

  return null;
}
