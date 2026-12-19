'use client';

import { useEffect, useState } from 'react';
import { holdAudioContext } from '@/lib/audio/sharedAudioContext';

/**
 * Live audio levels in dBFS, the way OBS meters them: per channel (left and
 * right), the peak of each frame with a falloff of about 24 dB a second, and
 * a peak-hold marker that stays for a second and a half. Honest: no stream or
 * no audio track gives null, never a made-up level.
 */

export const FLOOR_DB = -60;
const FALLOFF_DB_PER_S = 23.5;
const HOLD_MS = 1500;

export interface ChannelLevel { peak: number; hold: number }
export interface Levels { channels: ChannelLevel[]; /** Loudest current peak, for the number readout. */ now: number }

const toDb = (x: number) => (x > 0 ? Math.max(FLOOR_DB, 20 * Math.log10(x)) : FLOOR_DB);

export function useLevel(stream: MediaStream | null): Levels | null {
  const [levels, setLevels] = useState<Levels | null>(null);
  useEffect(() => {
    const track = stream?.getAudioTracks()[0];
    if (!stream || !track) { setLevels(null); return; }
    // The page's one AudioContext (it resumes itself on the next press when the browser held it back).
    const hold = holdAudioContext();
    if (!hold) { setLevels(null); return; }
    const { ctx } = hold;
    const source = ctx.createMediaStreamSource(new MediaStream([track]));
    const count = Math.min(2, Math.max(1, track.getSettings().channelCount ?? source.channelCount ?? 1));
    const split = ctx.createChannelSplitter(count);
    source.connect(split);
    const analysers = Array.from({ length: count }, (_, i) => { const a = ctx.createAnalyser(); a.fftSize = 1024; split.connect(a, i); return a; });
    const buf = new Float32Array(1024);
    const state = analysers.map(() => ({ peak: FLOOR_DB, hold: FLOOR_DB, heldAt: 0 }));
    let last = performance.now(), raf = 0, painted = 0;
    const tick = (t: number) => {
      const dt = (t - last) / 1000; last = t;
      analysers.forEach((a, i) => {
        a.getFloatTimeDomainData(buf);
        let max = 0;
        for (const v of buf) max = Math.max(max, Math.abs(v));
        const db = toDb(max), s = state[i];
        s.peak = db >= s.peak ? db : Math.max(db, s.peak - FALLOFF_DB_PER_S * dt);
        if (db >= s.hold || t - s.heldAt > HOLD_MS) { s.hold = db; s.heldAt = t; }
      });
      if (t - painted > 33) { // about 30 updates a second is smooth and cheap
        painted = t;
        setLevels({ channels: state.map((s) => ({ peak: s.peak, hold: s.hold })), now: Math.max(...state.map((s) => s.peak)) });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); source.disconnect(); split.disconnect(); hold.release(); };
  }, [stream]);
  return levels;
}
