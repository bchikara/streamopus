'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_KEEP_PAUSE_SEC, DEFAULT_MIN_SILENCE_SEC, type CleanupResult } from '@/lib/edit/cleanup';

/**
 * Asks for the take's clean-up suggestions once and keeps them while the
 * panel is open. The fetcher is handed in (the panel itself never talks to
 * the server); it answers 'preparing' while the take's waveform is still
 * being drawn, and this asks again every few seconds.
 */

export interface CleanupFound extends CleanupResult { fillersSupported?: boolean; silencesSupported?: boolean }
export type CleanupFetcher = () => Promise<CleanupFound | 'preparing' | null>;
export type CleanupStatus = 'idle' | 'looking' | 'preparing' | 'ready' | 'failed';

/** The shortest silence the panel lets a person ask for; the fetcher should ask the server for at least these. */
export const MIN_SILENCE_FLOOR_SEC = 0.5;
const RETRY_MS = 3000;
const MAX_TRIES = 60;

export function useCleanup(fetcher: CleanupFetcher | undefined) {
  const [status, setStatus] = useState<CleanupStatus>('idle');
  const [found, setFound] = useState<CleanupFound | null>(null);
  const [minSilence, setMinSilence] = useState(DEFAULT_MIN_SILENCE_SEC);
  const [keepPause, setKeepPause] = useState(DEFAULT_KEEP_PAUSE_SEC);
  const run = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => { run.current++; window.clearTimeout(timer.current); }, []);

  const look = useCallback(() => {
    if (!fetcher) return;
    const mine = ++run.current;
    window.clearTimeout(timer.current);
    setStatus('looking');
    const ask = (tries: number) => {
      fetcher().then((answer) => {
        if (run.current !== mine) return;
        if (answer === 'preparing' && tries < MAX_TRIES) { setStatus('preparing'); timer.current = window.setTimeout(() => ask(tries + 1), RETRY_MS); return; }
        if (!answer || answer === 'preparing') { setStatus('failed'); return; }
        setFound(answer);
        setStatus('ready');
      }).catch(() => { if (run.current === mine) setStatus('failed'); });
    };
    ask(0);
  }, [fetcher]);

  return { status, found, look, minSilence, setMinSilence, keepPause, setKeepPause };
}

export type CleanupState = ReturnType<typeof useCleanup>;
