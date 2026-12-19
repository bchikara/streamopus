'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * "Reduce motion" (Discord and Zoom accessibility settings): off follows the
 * system setting; on stops slides, fades and pulses everywhere in Cue on
 * this computer. Framer Motion follows it through MotionConfig, CSS
 * animations through the `reduce-motion` class on <html> (globals.css).
 */
const KEY = 'cue:reduce-motion';
const EVENT = 'cue:reduce-motion-changed';

function read(): boolean {
  try { return localStorage.getItem(KEY) === 'true'; } catch { return false; }
}

export function useReduceMotion(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const sync = () => { const v = read(); setOn(v); document.documentElement.classList.toggle('reduce-motion', v); };
    sync();
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  const set = useCallback((v: boolean) => {
    try { localStorage.setItem(KEY, String(v)); } catch { /* this tab only */ }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [on, set];
}
