'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { useStageState } from '@/lib/studio/stageStore';
import { applyLocal, DEFAULT_MIX, readMix, type MixSet, type ProgramMix } from '@/lib/audio/programMix';
import { Track, type Room } from 'livekit-client';
import { holdAudioContext } from '@/lib/audio/sharedAudioContext';
import { CLIP_DB, clipStep, peakOf, toDb } from '@/lib/audio/programMix';

/**
 * The Mixer's state: the server's program mix (crew stage state, socket `mix:set`) with this
 * person's own fader moves laid over it until the server's copy catches up, so a fader never jumps
 * back while it is dragged. Sends are paced (one every SEND_MS while dragging, the last one always).
 */

const SEND_MS = 150;
const SETTLE_MS = 1200;

export function useMixer(socket: Socket | null, sessionId: string) {
  const state = useStageState();
  const server = state?.sessionId === sessionId ? readMix(state.mix) : DEFAULT_MIX;
  const [local, setLocal] = useState<{ mix: ProgramMix; at: number } | null>(null);
  const [error, setError] = useState('');
  const pending = useRef<Map<string, MixSet>>(new Map());
  const timer = useRef<number | null>(null);

  const flush = useCallback(() => {
    timer.current = null;
    pending.current.forEach((c) => socket?.emit('mix:set', { sessionId, ...c }));
    pending.current.clear();
  }, [socket, sessionId]);

  const change = useCallback((c: MixSet) => {
    setError('');
    setLocal((cur) => ({ mix: applyLocal(cur?.mix ?? server, c), at: Date.now() }));
    const key = c.target === 'person' ? `p:${c.person}` : c.target;
    pending.current.set(key, { ...(pending.current.get(key) ?? {}), ...c } as MixSet);
    if (timer.current === null) timer.current = window.setTimeout(flush, SEND_MS);
  }, [server, flush]);

  useEffect(() => {
    if (!socket) return;
    const onError = (d: { message?: string }) => setError(d.message ?? 'The mix could not be changed.');
    socket.on('mix:error', onError);
    return () => { socket.off('mix:error', onError); };
  }, [socket]);

  // Once the fader has been still for a moment, the server's copy is the truth again.
  useEffect(() => {
    if (!local) return;
    const id = window.setTimeout(() => setLocal(null), SETTLE_MS);
    return () => window.clearTimeout(id);
  }, [local]);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);

  return { mix: local?.mix ?? server, change, error, stage: state?.stage ?? [] };
}

const TRACK_LOOK_MS = 500;

/** Each person's microphone as this browser has it, from the LiveKit room (identity = user id, as the stream renderer reads it). */
function micsOf(room: Room | null, ids: readonly string[]): Map<string, MediaStreamTrack> {
  const out = new Map<string, MediaStreamTrack>();
  if (!room) return out;
  for (const id of ids) {
    const pub = id === room.localParticipant.identity ? room.localParticipant.getTrackPublication(Track.Source.Microphone) : room.remoteParticipants.get(id)?.getTrackPublication(Track.Source.Microphone);
    const t = pub?.track?.mediaStreamTrack;
    if (t && t.readyState === 'live') out.set(id, t);
  }
  return out;
}

/**
 * The microphone track of each person on stage, looked up twice a second: a remote person's track
 * arrives (and is replaced on a device change) without anything in React changing.
 */
export function useMicTracks(getRoom: () => Room | null, ids: readonly string[]): Map<string, MediaStreamTrack> {
  const [mics, setMics] = useState<Map<string, MediaStreamTrack>>(() => micsOf(getRoom(), ids));
  const key = ids.join(',');
  useEffect(() => {
    const look = () => setMics((cur) => {
      const next = micsOf(getRoom(), key ? key.split(',') : []);
      const same = next.size === cur.size && [...next].every(([id, t]) => cur.get(id) === t);
      return same ? cur : next;
    });
    look();
    const id = window.setInterval(look, TRACK_LOOK_MS);
    return () => window.clearInterval(id);
  }, [getRoom, key]);
  return mics;
}

/**
 * What the program sounds like, measured here: each voice through its program level into one sum
 * (not played), the same sum the stream renderer makes (components/stage/ProgramAudio.tsx). Its
 * loudest peak drives the master meter and the clipping line. `voices` are this browser's copies.
 */
export function useProgramMeter(voices: Array<{ id: string; track: MediaStreamTrack; level: number }>, master: number) {
  const meter = useRef<HTMLDivElement | null>(null);
  const [clipping, setClipping] = useState(false);
  const graph = useRef<{ sum: GainNode; nodes: Map<string, { src: MediaStreamAudioSourceNode; gain: GainNode }> } | null>(null);
  const hold = useRef<ReturnType<typeof holdAudioContext>>(null);

  useEffect(() => {
    const h = holdAudioContext();
    if (!h) return;
    hold.current = h;
    const sum = h.ctx.createGain();
    const an = h.ctx.createAnalyser();
    an.fftSize = 8192; // 170 ms: longer than the 100 ms between reads, so no peak falls between them
    sum.connect(an);
    graph.current = { sum, nodes: new Map() };
    const buf = new Float32Array(an.fftSize);
    let until = 0;
    const id = window.setInterval(() => {
      an.getFloatTimeDomainData(buf);
      const db = toDb(peakOf(buf));
      const el = meter.current;
      if (el) { el.style.setProperty('--fill', String(Math.max(0, (db + 60) / 60))); el.dataset.db = db.toFixed(1); el.dataset.clip = db >= CLIP_DB ? 'true' : 'false'; }
      until = clipStep(until, db, Date.now());
      setClipping(Date.now() < until);
    }, 100);
    return () => {
      window.clearInterval(id);
      graph.current?.nodes.forEach((n) => { n.src.disconnect(); n.gain.disconnect(); });
      sum.disconnect(); an.disconnect(); graph.current = null; hold.current = null; h.release();
    };
  }, []);

  useEffect(() => {
    const g = graph.current;
    const h = hold.current;
    if (!g || !h) return;
    g.sum.gain.value = master;
    // One source per track in a stream of its own (as lib/audio/levelMeter.ts does).
    const want = new Map<string, { track: MediaStreamTrack; level: number }>(voices.map((v) => [`${v.id}:${v.track.id}`, v]));
    g.nodes.forEach((n, key) => { if (!want.has(key)) { n.src.disconnect(); n.gain.disconnect(); g.nodes.delete(key); } });
    want.forEach((v, key) => {
      let n = g.nodes.get(key);
      if (!n) {
        const src = h.ctx.createMediaStreamSource(new MediaStream([v.track]));
        const gain = h.ctx.createGain();
        src.connect(gain); gain.connect(g.sum);
        n = { src, gain };
        g.nodes.set(key, n);
      }
      n.gain.gain.value = v.level;
    });
    void h.ctx.resume().catch(() => undefined);
  }, [voices, master]);

  return { meter, clipping };
}
