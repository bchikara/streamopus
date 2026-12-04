'use client';

import { useEffect, useMemo, useState } from 'react';
import { RoomEvent, type Room } from 'livekit-client';
import type { Scene } from './scene';
import { applyMedia, readMedia } from './playback';
import { ALERTS_TOPIC, applyAlert, readAlertMessage, type AlertCue } from './alerts';
import { applyPackFeed, packFeed } from '@/lib/packs/bridge';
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

/**
 * The playing alert from the room's `alerts` data messages (backend
 * services/alerts/alertPipeline.ts): set when one starts, cleared when its
 * time is up or the host skips it. Never replayed to a late joiner.
 */
export function useAlertCue(room: Room | null): AlertCue | null {
  const [alert, setAlert] = useState<AlertCue | null>(null);
  useEffect(() => {
    if (!room) return;
    const onData = (payload: Uint8Array, _p?: unknown, _k?: unknown, topic?: string) => {
      if (topic !== ALERTS_TOPIC) return;
      const m = readAlertMessage(payload, Date.now());
      if (!m) return;
      if ('play' in m) setAlert(m.play);
      else setAlert((a) => (a && a.id === m.stop ? null : a));
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => { room.off(RoomEvent.DataReceived, onData); };
  }, [room]);
  useEffect(() => {
    if (!alert) return;
    const id = window.setTimeout(() => setAlert((a) => (a === alert ? null : a)), Math.max(0, alert.until - Date.now()));
    return () => window.clearTimeout(id);
  }, [alert]);
  return alert;
}

/** The scene with the live show applied, redrawn when a fired graphic's time is up; a playing alert fills the Alerts layer. */
export function useShowScene(scene: Scene | null, show: ShowState | null, offset: number, moment: MomentCue | null, alert: AlertCue | null = null): Scene | null {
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
  const shown = useMemo(() => (scene ? applyShow(scene, show, { now, offset, moment }) : applyMedia(null, readMedia(show?.media), offset)), [scene, show, offset, moment, now]);
  // Clean feed has already hidden the Alerts layer with every other overlay, so nothing pops there.
  // An imported pack's theme layers get the same show, alert and fired graphics over the bridge (lib/packs/bridge.ts).
  return useMemo(() => applyPackFeed(applyAlert(shown, alert), packFeed(show, offset, moment, alert, now)), [shown, alert, show, offset, moment, now]);
}
