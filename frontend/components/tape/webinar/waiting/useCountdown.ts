'use client';

import { useEffect, useState } from 'react';

/** "Starts in 4 min 05 s", ticking each second; "Starting any moment" once the time has come. */
export function countdownText(left: number): string {
  if (left <= 0) return 'Starting any moment';
  const d = Math.floor(left / 86400000); const h = Math.floor(left / 3600000) % 24; const m = Math.floor(left / 60000) % 60; const s = Math.floor(left / 1000) % 60;
  return d ? `Starts in ${d} d ${h} h` : h ? `Starts in ${h} h ${m} min` : `Starts in ${m} min ${String(s).padStart(2, '0')} s`;
}

export function useCountdown(start: number): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  return countdownText(start - now);
}

/** True once `at` has passed, re-checked each second (the waiting room opening while the page is open). */
export function usePassed(at: number): boolean {
  const [passed, setPassed] = useState(() => Date.now() >= at);
  useEffect(() => {
    if (passed) return;
    const t = window.setInterval(() => { if (Date.now() >= at) setPassed(true); }, 1000);
    return () => window.clearInterval(t);
  }, [at, passed]);
  return passed;
}
