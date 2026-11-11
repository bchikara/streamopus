'use client';

import { useEffect, useRef, useState } from 'react';

/** State for the playable studio: a recording clock, per-person uploads, and Maya's Wi-Fi. */

export type Phase = 'idle' | 'recording' | 'saved';

export interface Person { id: 'maya' | 'sam'; name: string; device: string; cam: string; poster: string }

export const PEOPLE: readonly Person[] = [
  { id: 'maya', name: 'Maya', device: 'her device', cam: '/landing/tape/cam-maya.mp4', poster: '/landing/tape/cam-maya.jpg' },
  { id: 'sam', name: 'Sam', device: 'his device', cam: '/landing/tape/cam-sam.mp4', poster: '/landing/tape/cam-sam.jpg' },
];

const TICK_MS = 200;
const UPLOAD_LAG = 1.5;
const CATCH_UP = 3;

export interface Tracks { elapsed: number; uploaded: Record<Person['id'], number> }
const ZERO: Tracks = { elapsed: 0, uploaded: { maya: 0, sam: 0 } };

function advance(t: Tracks, dt: number, mayaOnline: boolean): Tracks {
  const elapsed = t.elapsed + dt;
  const target = Math.max(0, elapsed - UPLOAD_LAG);
  const step = (cur: number, online: boolean) => (online ? Math.min(target, cur + dt * CATCH_UP) : cur);
  return { elapsed, uploaded: { maya: step(t.uploaded.maya, mayaOnline), sam: step(t.uploaded.sam, true) } };
}

export function useStudio() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [online, setOnline] = useState(true);
  const [tracks, setTracks] = useState<Tracks>(ZERO);
  const onlineRef = useRef(online);
  useEffect(() => { onlineRef.current = online; }, [online]);

  useEffect(() => {
    if (phase !== 'recording') return;
    const id = window.setInterval(() => setTracks((t) => advance(t, TICK_MS / 1000, onlineRef.current)), TICK_MS);
    return () => window.clearInterval(id);
  }, [phase]);

  // After Stop, the uploads finish on their own: the honest ending, not an instant "done".
  useEffect(() => {
    if (phase !== 'saved') return;
    const id = window.setInterval(() => setTracks((t) => ({
      elapsed: t.elapsed,
      uploaded: { maya: Math.min(t.elapsed, t.uploaded.maya + 0.6), sam: Math.min(t.elapsed, t.uploaded.sam + 0.6) },
    })), TICK_MS);
    return () => window.clearInterval(id);
  }, [phase]);

  const record = () => { setTracks(ZERO); setOnline(true); setPhase('recording'); };
  const stop = () => { setOnline(true); setPhase('saved'); };
  const toggleWifi = () => setOnline((o) => !o);
  return { phase, online, tracks, record, stop, toggleWifi };
}

