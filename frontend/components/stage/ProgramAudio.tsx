'use client';

import { createContext, useEffect, useRef, useState } from 'react';
import { holdAudioContext, type AudioHold } from '@/lib/audio/sharedAudioContext';
import { peakOf, toDb } from '@/lib/audio/programMix';

/**
 * The stream renderer's sound (app/egress): every voice, scene sound and soundboard track goes
 * through its own gain (the program mix, lib/audio/programMix.ts) into one sum, which is what the
 * page plays and what egress captures, so the stream and the program recording hear the Mixer.
 * A meter on the sum is kept on `data-program-db` (the loudest peak of the last second) for checks.
 *
 * The OBS / vMix channel-strip model: one gain per source, one master. Each stream is still
 * attached to a muted <audio> element (Chrome only feeds a remote WebRTC track to Web Audio while a
 * media element holds it). Until the page's AudioContext is running, or without Web Audio at all,
 * the elements play the sound themselves at their level (capped at 100%), as the page did before,
 * so the stream is never silent because of the mixer.
 */

export interface ProgramChannel { key: string; stream: MediaStream; level: number }

/** Music and clips played into the show by this page's own players (components/stage/SyncedMedia.tsx): their level. */
export const ProgramMusicLevel = createContext(1);

const METER_MS = 100;
const WINDOW = 10;

interface Node { src: MediaStreamAudioSourceNode; gain: GainNode; stream: MediaStream }

function useMixGraph(): { hold: AudioHold | null; sum: GainNode | null; running: boolean; meter: React.RefObject<HTMLDivElement | null> } {
  const [hold, setHold] = useState<AudioHold | null>(null);
  const [sum, setSum] = useState<GainNode | null>(null);
  const [running, setRunning] = useState(false);
  const meter = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const h = holdAudioContext();
    if (!h) return;
    const s = h.ctx.createGain();
    const an = h.ctx.createAnalyser();
    an.fftSize = 8192; // 170 ms: longer than the 100 ms between reads, so no peak falls between them
    s.connect(an);
    s.connect(h.ctx.destination);
    const onState = () => setRunning(h.ctx.state === 'running');
    h.ctx.addEventListener('statechange', onState);
    onState();
    void h.ctx.resume().catch(() => undefined);
    const buf = new Float32Array(an.fftSize);
    const peaks: number[] = [];
    const timer = window.setInterval(() => {
      an.getFloatTimeDomainData(buf);
      peaks.push(peakOf(buf));
      if (peaks.length > WINDOW) peaks.shift();
      meter.current?.setAttribute('data-program-db', toDb(Math.max(...peaks)).toFixed(1));
    }, METER_MS);
    setHold(h); setSum(s);
    return () => { window.clearInterval(timer); h.ctx.removeEventListener('statechange', onState); s.disconnect(); an.disconnect(); h.release(); };
  }, []);
  return { hold, sum, running, meter };
}

/** Keeps one source and gain per channel, connected to the sum, at its level. */
function useChannels(channels: ProgramChannel[], hold: AudioHold | null, sum: GainNode | null): void {
  const nodes = useRef(new Map<string, Node>());
  useEffect(() => {
    if (!hold || !sum) return;
    const map = nodes.current;
    const want = new Map(channels.map((c) => [c.key, c]));
    map.forEach((n, key) => {
      const c = want.get(key);
      if (c && c.stream === n.stream) return;
      n.src.disconnect(); n.gain.disconnect(); map.delete(key);
    });
    want.forEach((c, key) => {
      let n = map.get(key);
      if (!n) {
        if (!c.stream.getAudioTracks().length) return;
        const src = hold.ctx.createMediaStreamSource(c.stream);
        const gain = hold.ctx.createGain();
        src.connect(gain); gain.connect(sum);
        n = { src, gain, stream: c.stream };
        map.set(key, n);
      }
      n.gain.gain.setTargetAtTime(c.level, hold.ctx.currentTime, 0.02);
    });
  }, [channels, hold, sum]);
  useEffect(() => () => { nodes.current.forEach((n) => { n.src.disconnect(); n.gain.disconnect(); }); nodes.current.clear(); }, []);
}

function Element({ stream, level, viaMix }: { stream: MediaStream; level: number; viaMix: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => { if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream; }, [stream]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.muted = viaMix;
    el.volume = viaMix ? 1 : Math.min(1, Math.max(0, level));
  }, [level, viaMix]);
  return <audio ref={ref} autoPlay />;
}

export function ProgramAudio({ channels }: { channels: ProgramChannel[] }) {
  const { hold, sum, running, meter } = useMixGraph();
  useChannels(channels, hold, sum);
  const viaMix = Boolean(hold && sum && running);
  return (
    <>
      {channels.map((c) => <Element key={c.key} stream={c.stream} level={c.level} viaMix={viaMix} />)}
      <div ref={meter} hidden data-testid="program-level" data-program-db="-60" data-via-mix={viaMix ? 'true' : 'false'} data-levels={channels.map((c) => `${c.key.split(':').slice(0, 2).join(':')}=${c.level.toFixed(2)}`).join(' ')} />
    </>
  );
}
