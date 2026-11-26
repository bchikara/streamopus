'use client';

import { createContext, useEffect, useMemo, useRef } from 'react';
import { logger } from '@/lib/logger';
import { VoiceSidechain } from '@/lib/audio/voiceSidechain';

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
    let ctx: AudioContext;
    try { ctx = new AudioContext(); } catch (err) { logger.warn('[program] no Web Audio, clips will not duck', { error: String(err) }); return; }
    void ctx.resume().catch(() => undefined);
    const chain = new VoiceSidechain(ctx, () => latest.current.flatMap((s) => s.getAudioTracks()), (g) => {
      gain.current = g;
      subs.current.forEach((fn) => fn(g));
    });
    chain.start();
    return () => { chain.stop(); void ctx.close().catch(() => undefined); };
  }, []);

  return useMemo<DuckStore>(() => ({
    get: () => gain.current,
    subscribe: (fn) => { subs.current.add(fn); fn(gain.current); return () => { subs.current.delete(fn); }; },
  }), []);
}
