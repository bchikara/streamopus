'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Whether you see yourself mirrored (Meet / Zoom default: on, like a mirror).
 * Only your own view: guests, the program and the stream always show the
 * true picture unless the host flips a person (seat look `flip`).
 * Remembered on this computer; every tile that shows you follows it.
 */
const KEY = 'cue:mirror-self';
const EVENT = 'cue:mirror-self-changed';

function read(): boolean {
  try { return localStorage.getItem(KEY) !== 'false'; } catch { return true; }
}

export function useSelfMirror(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(true);
  useEffect(() => {
    setOn(read());
    const sync = () => setOn(read());
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  const set = useCallback((v: boolean) => {
    try { localStorage.setItem(KEY, String(v)); } catch { /* this tab only */ }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [on, set];
}
