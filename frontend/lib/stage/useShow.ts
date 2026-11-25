'use client';

import { useEffect, useMemo, useState } from 'react';
import { RoomEvent, type Room } from 'livekit-client';
import type { Scene } from './scene';
import { applyMedia, readMedia } from './playback';
import { SHOW_TOPIC, applyShow, nextChange, readCue, type MomentCue, type ShowState } from './show';

/**
 * The fired moment from the room's `show` data messages (backend
 * services/showControl.ts). Data messages are never replayed, so a reconnect
 * or a late joiner does not repeat an old moment.
 */
export function useMomentCue(room: Room | null): MomentCue | null {
  const [moment, setMoment] = useState<MomentCue | null>(null);
  useEffect(() => {
    if (!room) return;
    const onData = (payload: Uint8Array, _p?: unknown, _k?: unknown, topic?: string) => {
      if (topic !== SHOW_TOPIC) return;
      const cue = readCue(payload, Date.now());
      if (cue) setMoment(cue);
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => { room.off(RoomEvent.DataReceived, onData); };
  }, [room]);
  return moment;
}

/** The scene with the live show applied, redrawn when a fired graphic's time is up. */
export function useShowScene(scene: Scene | null, show: ShowState | null, offset: number, moment: MomentCue | null): Scene | null {
  const [tick, setTick] = useState(0);
  // `tick` only forces a fresh clock read when something expires.
  const now = useMemo(() => Date.now(), [scene, show, offset, moment, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const at = nextChange(show, offset, moment, now);
    if (at === null) return;
    const id = window.setTimeout(() => setTick((n) => n + 1), Math.max(0, at - Date.now()) + 30);
    return () => window.clearTimeout(id);
  }, [show, offset, moment, now]);
  // Without a scene a clip still airs, over the automatic layout (lib/stage/playback.ts applyMedia).
  return useMemo(() => (scene ? applyShow(scene, show, { now, offset, moment }) : applyMedia(null, readMedia(show?.media), offset)), [scene, show, offset, moment, now]);
}
