'use client';

import { createContext, useEffect, useMemo, useRef } from 'react';
import { logger } from '@/lib/logger';
import { VoiceSidechain } from '@/lib/audio/voiceSidechain';
import { holdAudioContext } from '@/lib/audio/sharedAudioContext';

/**
 * Ducking in the program mix (the stream page, so also the program
 * recording): a Web Audio sidechain on the voices this page plays drives the
 * level of a clip marked "Duck under voices", which this page plays from the
 * file (SyncedMedia.tsx). The studio's room hears the same envelope from the
 * host's browser (useRoomClipAudio.ts), both from lib/audio/liveDuck.ts.
 * Soundboard beds arrive already ducked (useBoardAudio.ts) and are not touched here.
 */

export interface DuckStore { get: () => number; subscribe: (fn: (gain: number) => void) => () => void }

/** The program's duck level; null outside the stream page (nothing is heard there). */
export const ProgramDuck = createContext<DuckStore | null>(null);

export function useProgramDuck(voices: readonly MediaStream[]): DuckStore {
  const latest = useRef<readonly MediaStream[]>(voices);
  useEffect(() => { latest.current = voices; }, [voices]);
  const gain = useRef(1);
  const subs = useRef(new Set<(g: number) => void>());

  useEffect(() => {
    // The page's one AudioContext (lib/audio/sharedAudioContext.ts), given back on unmount.
    const hold = holdAudioContext();
    if (!hold) { logger.warn('[program] no Web Audio, clips will not duck'); return; }
    const chain = new VoiceSidechain(hold.ctx, () => latest.current.flatMap((s) => s.getAudioTracks()), (g) => {
      gain.current = g;
      subs.current.forEach((fn) => fn(g));
    });
    chain.start();
    return () => { chain.stop(); hold.release(); };
  }, []);

  return useMemo<DuckStore>(() => ({
    get: () => gain.current,
    subscribe: (fn) => { subs.current.add(fn); fn(gain.current); return () => { subs.current.delete(fn); }; },
  }), []);
}
