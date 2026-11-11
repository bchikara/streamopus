'use client';

import { useEffect, useRef, useState } from 'react';

/** State for the playable studio: a recording clock, per-person uploads, and Maya's connection. */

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

/** Maya's connection in the demo. Slow is the common case: the call suffers, the recording doesn't. */
export type Network = 'good' | 'slow' | 'offline';
const MAYA_RATE: Record<Network, number> = { good: CATCH_UP, slow: 0.35, offline: 0 };

function advance(t: Tracks, dt: number, maya: Network): Tracks {
  const elapsed = t.elapsed + dt;
  const target = Math.max(0, elapsed - UPLOAD_LAG);
  const step = (cur: number, rate: number) => Math.min(target, cur + dt * rate);
  return { elapsed, uploaded: { maya: step(t.uploaded.maya, MAYA_RATE[maya]), sam: step(t.uploaded.sam, CATCH_UP) } };
}

export function useStudio() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [network, setNetwork] = useState<Network>('good');
  const [tracks, setTracks] = useState<Tracks>(ZERO);
  const networkRef = useRef(network);
  useEffect(() => { networkRef.current = network; }, [network]);

  useEffect(() => {
    if (phase !== 'recording') return;
    const id = window.setInterval(() => setTracks((t) => advance(t, TICK_MS / 1000, networkRef.current)), TICK_MS);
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

  const record = () => { setTracks(ZERO); setNetwork('good'); setPhase('recording'); };
  const stop = () => { setNetwork('good'); setPhase('saved'); };
  const online = network !== 'offline';
  return { phase, network, online, tracks, record, stop, setNetwork };
}

