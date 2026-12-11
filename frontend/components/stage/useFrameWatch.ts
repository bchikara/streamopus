'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { BUDGET, readHostMessage } from '@/lib/packs/bridge';
import { logger } from '@/lib/logger';

export type FrameState = 'loading' | 'ready' | 'fallback';

/**
 * The app's end of a pack-origin frame (an imported pack's screen, a custom
 * HTML widget): accepts only schema-valid messages from the host frame's own
 * window (lib/packs/bridge.ts readHostMessage), and gives up on a frame that
 * does not say `ready` in 5 s, stops its heartbeat, navigates, floods or
 * burns the main thread, so the caller shows its fallback instead. Restarts
 * when `restart` changes. `onReady` runs on every `ready` (a page may say it
 * twice: listening, then drawn).
 */
export function useFrameWatch(ref: RefObject<HTMLIFrameElement | null>, restart: string, onReady: () => void): FrameState {
  const [state, setState] = useState<FrameState>('loading');
  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    setState('loading');
    let lastBeat = Date.now();
    let strikes = 0;
    let isReady = false;
    const started = Date.now();
    const give = (why: string) => { logger.warn('sandboxed frame replaced by its fallback', { why }); setState('fallback'); };
    const onMessage = (e: MessageEvent) => {
      const m = readHostMessage(e.data, e.origin, Boolean(ref.current) && e.source === ref.current?.contentWindow);
      if (!m) return;
      if (m.t === 'beat') { lastBeat = Date.now(); strikes = m.lag > BUDGET.lagMs ? strikes + 1 : Math.max(0, strikes - 1); }
      else if (m.t === 'perf') strikes = m.busy > BUDGET.busyMsPerSec ? strikes + 1 : strikes;
      else if (m.t === 'ready') { isReady = true; setState('ready'); ready.current(); }
      else if (m.t === 'fail') give(m.why);
      else if (m.t === 'error') logger.warn('sandboxed frame error', { message: m.message });
      if (strikes >= BUDGET.strikes) give('too-slow');
    };
    window.addEventListener('message', onMessage);
    const watch = window.setInterval(() => {
      if (!isReady && Date.now() - started > BUDGET.readyMs) give('no-ready');
      else if (Date.now() - lastBeat > BUDGET.beatGapMs) give('no-beat');
    }, 1000);
    return () => { window.removeEventListener('message', onMessage); window.clearInterval(watch); };
  }, [ref, restart]);
  return state;
}
