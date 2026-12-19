'use client';

import { useEffect } from 'react';
import { Track, type Room } from 'livekit-client';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { frameMeter, levelDb } from '@/lib/studio/streamHealth';
import { holdAudioContext, type AudioHold } from '@/lib/audio/sharedAudioContext';

/**
 * The stream page reports how it is drawing (tracker stream-health): frames
 * painted per second and late frames (from animation frame gaps), the
 * loudest sound it played (an analyser on each audio track it receives), and
 * the data arriving from the room (LiveKit's per-track bitrate). Every 3 s it
 * posts one reading to POST /api/livekit/egress/health, signed with its own
 * egress token. LiveKit Egress does not expose its encoder's numbers, so this
 * is the closest honest reading of the stream's health.
 */

const REPORT_MS = 3000;
const LEVEL_MS = 250;

interface Meter { ctx: AudioContext | null; hold: AudioHold | null; nodes: Map<string, { src: MediaStreamAudioSourceNode; an: AnalyserNode }>; buf: Float32Array<ArrayBuffer> }

function audioTracks(room: Room): Map<string, MediaStreamTrack> {
  const out = new Map<string, MediaStreamTrack>();
  room.remoteParticipants.forEach((p) => p.trackPublications.forEach((pub) => {
    const t = pub.track?.mediaStreamTrack;
    if (pub.kind === Track.Kind.Audio && pub.isSubscribed && t && t.readyState === 'live') out.set(pub.trackSid, t);
  }));
  return out;
}

/** The loudest track right now, in dBFS; analysers follow the tracks the page receives. */
function loudest(room: Room, m: Meter): number {
  const tracks = audioTracks(room);
  if (!m.ctx && tracks.size) {
    // The page's shared context (lib/audio/sharedAudioContext.ts), borrowed while there is sound to measure.
    m.hold = holdAudioContext();
    m.ctx = m.hold?.ctx ?? null;
  }
  m.nodes.forEach((node, sid) => { if (!tracks.has(sid)) { node.src.disconnect(); m.nodes.delete(sid); } });
  let best = -100;
  tracks.forEach((t, sid) => {
    if (!m.ctx) return;
    let node = m.nodes.get(sid);
    if (!node) {
      const src = m.ctx.createMediaStreamSource(new MediaStream([t]));
      const an = m.ctx.createAnalyser();
      an.fftSize = 1024;
      src.connect(an);
      node = { src, an };
      m.nodes.set(sid, node);
    }
    node.an.getFloatTimeDomainData(m.buf);
    best = Math.max(best, levelDb(m.buf));
  });
  return best;
}

function incomingKbps(room: Room): number {
  let bits = 0;
  room.remoteParticipants.forEach((p) => p.trackPublications.forEach((pub) => { bits += pub.track?.currentBitrate ?? 0; }));
  return Math.round(bits / 1000);
}

export function useRendererHealth(room: Room | null, token: string | null, format: string): void {
  useEffect(() => {
    if (!room || !token) return;
    const meter: Meter = { ctx: null, hold: null, nodes: new Map(), buf: new Float32Array(1024) };
    let gaps: number[] = [];
    let last = performance.now();
    let spanStart = last;
    let peak = -100;
    let raf = requestAnimationFrame(function frame(now) {
      gaps.push(now - last);
      last = now;
      raf = requestAnimationFrame(frame);
    });
    const levels = window.setInterval(() => {
      try { peak = Math.max(peak, loudest(room, meter)); } catch (err) { logger.debug('[RendererHealth] level failed', { error: String(err) }); }
    }, LEVEL_MS);
    const report = window.setInterval(() => {
      const now = performance.now();
      const { fps, dropped } = frameMeter(gaps, now - spanStart);
      const body = { token, format, fps, dropped, kbps: incomingKbps(room), levelDb: peak };
      gaps = [];
      spanStart = now;
      peak = -100;
      void fetch(`${API_BASE_URL}/api/livekit/egress/health`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .catch((err: unknown) => logger.debug('[RendererHealth] report failed', { error: String(err) }));
    }, REPORT_MS);
    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(levels);
      window.clearInterval(report);
      meter.nodes.forEach((n) => n.src.disconnect());
      meter.hold?.release();
    };
  }, [room, token, format]);
}
