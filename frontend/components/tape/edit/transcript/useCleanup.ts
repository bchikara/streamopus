'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_KEEP_PAUSE_SEC, DEFAULT_MIN_SILENCE_SEC, type CleanupResult, type SilenceSuggestion } from '@/lib/edit/cleanup';
import type { BoringState } from '@/lib/edit/smartTools';

/**
 * Asks for the take's clean-up suggestions once and keeps them while the
 * panel is open. The fetcher is handed in (the panel itself never talks to
 * the server); it answers 'preparing' while the take's waveform is still
 * being drawn, and this asks again every few seconds. The long pause
 * finder needs the picture read too, which takes longer on a long file: while
 * it is, the rest is shown and this asks again quietly until it is there.
 * A new fetcher (another source added, an added source's words arrived)
 * asks again.
 */

export interface CleanupFound extends CleanupResult {
  fillersSupported?: boolean; silencesSupported?: boolean;
  /** Long pauses with a still picture (lib/edit/smartTools.ts), and whether the picture has been read yet. */
  boring?: SilenceSuggestion[]; boringState?: BoringState;
}
export type CleanupFetcher = () => Promise<CleanupFound | 'preparing' | null>;
export type CleanupStatus = 'idle' | 'looking' | 'preparing' | 'ready' | 'failed';

/** The shortest silence the panel lets a person ask for; the fetcher should ask the server for at least these. */
export const MIN_SILENCE_FLOOR_SEC = 0.5;
/** The shortest long pause the panel lets a person ask for; the fetcher asks the server for all of these. */
export const MIN_BORING_FLOOR_SEC = 2;
export const DEFAULT_MIN_BORING_SEC = 4;
/** "Shorten" leaves this much of a long pause, as Descript's Shorten word gaps leaves a target length. */
export const SHORTEN_TO_SEC = 1;
const RETRY_MS = 3000;
const MAX_TRIES = 60;
const PICTURE_RETRY_MS = 8000;
const PICTURE_TRIES = 75;

export function useCleanup(fetcher: CleanupFetcher | undefined) {
  const [status, setStatus] = useState<CleanupStatus>('idle');
  const [found, setFound] = useState<CleanupFound | null>(null);
  const [minSilence, setMinSilence] = useState(DEFAULT_MIN_SILENCE_SEC);
  const [keepPause, setKeepPause] = useState(DEFAULT_KEEP_PAUSE_SEC);
  const [minBoring, setMinBoring] = useState(DEFAULT_MIN_BORING_SEC);
  const [shorten, setShorten] = useState(false);
  const run = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => { run.current++; window.clearTimeout(timer.current); }, []);

  const look = useCallback(() => {
    if (!fetcher) return;
    const mine = ++run.current;
    window.clearTimeout(timer.current);
    setStatus((s) => (s === 'ready' ? s : 'looking'));
    const ask = (tries: number) => {
      fetcher().then((answer) => {
        if (run.current !== mine) return;
        if (answer === 'preparing' && tries < MAX_TRIES) { setStatus((s) => (s === 'ready' ? s : 'preparing')); timer.current = window.setTimeout(() => ask(tries + 1), RETRY_MS); return; }
        if (!answer || answer === 'preparing') { setStatus((s) => (s === 'ready' ? s : 'failed')); return; }
        setFound(answer);
        setStatus('ready');
        if (answer.boringState === 'preparing' && tries < PICTURE_TRIES) timer.current = window.setTimeout(() => ask(tries + 1), PICTURE_RETRY_MS);
      }).catch(() => { if (run.current === mine) setStatus((s) => (s === 'ready' ? s : 'failed')); });
    };
    ask(0);
  }, [fetcher]);

  // A new fetcher means new sources or words: ask again, keeping what is shown meanwhile.
  const asked = useRef(false);
  useEffect(() => { if (status !== 'idle') asked.current = true; }, [status]);
  useEffect(() => { if (asked.current) look(); }, [look]);

  return { status, found, look, minSilence, setMinSilence, keepPause, setKeepPause, minBoring, setMinBoring, shorten, setShorten };
}

export type CleanupState = ReturnType<typeof useCleanup>;
