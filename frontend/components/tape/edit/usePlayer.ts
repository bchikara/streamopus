'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { EditSource } from '@/lib/edit/api';
import type { EditDoc } from '@/lib/edit/doc';
import { PlayerEngine, type PlayerState } from '@/lib/edit/player/engine';

const IDLE: PlayerState = { playing: false, waiting: false, rate: 1, status: {} };
const noop = () => () => undefined;

/** The preview player for one take (lib/edit/player/engine.ts), kept on the latest document. Null until the page has mounted. */
export function usePlayer(source: EditSource, doc: EditDoc): { player: PlayerEngine | null; state: PlayerState } {
  const [player, setPlayer] = useState<PlayerEngine | null>(null);
  const first = useRef(doc);
  useEffect(() => {
    const engine = new PlayerEngine(source, first.current);
    setPlayer(engine);
    // For measuring sync from a browser console or a test (reads only).
    (window as unknown as { __cuePlayer?: PlayerEngine }).__cuePlayer = engine;
    return () => { engine.destroy(); setPlayer(null); };
  }, [source]);
  useEffect(() => { player?.setDoc(doc); }, [player, doc]);
  const state = useSyncExternalStore(player ? player.subscribe : noop, player ? player.getState : () => IDLE, () => IDLE);
  return { player, state };
}

/** The edited time, re-rendered at most `hz` times a second (for readouts; anything that moves every frame listens to the player itself). */
export function useEditedTime(player: PlayerEngine | null, hz = 10): number {
  const [t, setT] = useState(0);
  useEffect(() => {
    if (!player) return;
    let last = -1;
    let shown = -1;
    return player.onTime((now) => {
      const stamp = performance.now();
      if (now === shown || (stamp - last < 1000 / hz && Math.abs(now - shown) < 1)) return;
      last = stamp; shown = now;
      setT(now);
    });
  }, [player, hz]);
  return t;
}
