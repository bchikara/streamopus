import { holdAudioContext, type AudioHold } from './sharedAudioContext';

/**
 * Live loudness of audio tracks, for every meter on the page: one analyser
 * per track (the mic button and your own tile share it), on the page's one
 * AudioContext, read by a single timer at METER_MS while anyone watches.
 * Before, each meter built its own AudioContext and its own timer or
 * requestAnimationFrame loop, and rebuilt both whenever its stream object
 * changed. Listeners get the raw RMS (0..1) and apply their own scale and
 * smoothing.
 */

export const METER_MS = 66;

type Listener = (rms: number) => void;

interface Tap { hold: AudioHold; src: MediaStreamAudioSourceNode; an: AnalyserNode; buf: Float32Array<ArrayBuffer>; listeners: Set<Listener> }

const taps = new Map<MediaStreamTrack, Tap>();
let timer: ReturnType<typeof setInterval> | null = null;

function rmsOf(tap: Tap): number {
  tap.an.getFloatTimeDomainData(tap.buf);
  let sum = 0;
  for (let i = 0; i < tap.buf.length; i++) sum += tap.buf[i] * tap.buf[i];
  return Math.sqrt(sum / tap.buf.length);
}

function tick(): void {
  taps.forEach((tap, track) => {
    const rms = track.readyState === 'live' ? rmsOf(tap) : 0;
    tap.listeners.forEach((fn) => fn(rms));
  });
}

function open(track: MediaStreamTrack): Tap | null {
  const hold = holdAudioContext();
  if (!hold) return null;
  try {
    const src = hold.ctx.createMediaStreamSource(new MediaStream([track]));
    const an = hold.ctx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    return { hold, src, an, buf: new Float32Array(an.fftSize), listeners: new Set() };
  } catch {
    hold.release();
    return null;
  }
}

function close(track: MediaStreamTrack, tap: Tap): void {
  taps.delete(track);
  tap.src.disconnect();
  tap.an.disconnect();
  tap.hold.release();
  if (taps.size === 0 && timer) { clearInterval(timer); timer = null; }
}

/** Calls `fn` with the track's RMS every METER_MS until the returned function is called. No Web Audio: never called. */
export function watchLevel(track: MediaStreamTrack, fn: Listener): () => void {
  let tap = taps.get(track) ?? null;
  if (!tap) {
    tap = open(track);
    if (!tap) return () => undefined;
    taps.set(track, tap);
  }
  tap.listeners.add(fn);
  if (!timer) timer = setInterval(tick, METER_MS);
  const mine = tap;
  return () => {
    mine.listeners.delete(fn);
    if (mine.listeners.size === 0 && taps.get(track) === mine) close(track, mine);
  };
}
