/**
 * Waiting-room music made by Cue itself, played in the viewer's browser with
 * Web Audio: nothing is downloaded and no one else owns it, so it is free to
 * play on any show (StreamYard warns its own library gives no protection
 * against copyright claims). Each bed is a short chord loop with a light
 * rhythm, kept quiet and unobtrusive like a lobby loop. The patterns are pure
 * data (checked in __checks__/waiting-room.check.mjs); `playBed` schedules them.
 */

export type MusicBed = 'calm' | 'lofi' | 'bright';

export const MUSIC_BEDS: ReadonlyArray<{ id: MusicBed; name: string; hint: string }> = [
  { id: 'calm', name: 'Calm', hint: 'Slow, soft chords' },
  { id: 'lofi', name: 'Lo-fi', hint: 'Mellow beat' },
  { id: 'bright', name: 'Bright', hint: 'Upbeat and light' },
];

export interface BedPattern {
  bpm: number;
  /** One chord per bar, as MIDI note numbers. */
  chords: number[][];
  /** Sixteenth steps in a bar with a kick, a hat, an arpeggio note. */
  kick: number[];
  hat: number[];
  arp: number[];
  /** Pad brightness (low-pass cutoff, Hz). */
  cutoff: number;
}

export const BED_PATTERNS: Record<MusicBed, BedPattern> = {
  calm: { bpm: 64, chords: [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 69]], kick: [], hat: [], arp: [0, 6, 10], cutoff: 1400 },
  lofi: { bpm: 78, chords: [[62, 65, 69, 72], [55, 59, 62, 65], [60, 64, 67, 71], [57, 61, 64, 67]], kick: [0, 7, 10], hat: [4, 12], arp: [2, 14], cutoff: 1100 },
  bright: { bpm: 104, chords: [[65, 69, 72], [60, 64, 67], [67, 71, 74], [57, 60, 64]], kick: [0, 8], hat: [2, 6, 10, 14], arp: [0, 3, 6, 8, 11, 14], cutoff: 2600 },
};

export const midiHz = (n: number): number => 440 * 2 ** ((n - 69) / 12);

/** Seconds per sixteenth step. */
export const stepSec = (bpm: number): number => 60 / bpm / 4;

/** The note the arpeggio plays on a step: walks up the chord, an octave above. */
export function arpNote(chord: number[], step: number): number {
  const order = [...chord].sort((a, b) => a - b);
  return order[step % order.length] + 12;
}

/** Host volume (0..100) to a gain: a lobby loop sits well under speech even at 100. */
export const gainOf = (volume: number): number => Math.max(0, Math.min(100, volume)) / 100 * 0.35;

function tone(ctx: AudioContext, out: AudioNode, o: { hz: number; at: number; dur: number; type: OscillatorType; level: number; attack: number }): void {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = o.type;
  osc.frequency.value = o.hz;
  env.gain.setValueAtTime(0, o.at);
  env.gain.linearRampToValueAtTime(o.level, o.at + o.attack);
  env.gain.exponentialRampToValueAtTime(0.0001, o.at + o.dur);
  osc.connect(env).connect(out);
  osc.start(o.at);
  osc.stop(o.at + o.dur + 0.05);
}

function noiseHit(ctx: AudioContext, out: AudioNode, at: number, noise: AudioBuffer): void {
  const src = ctx.createBufferSource();
  const hp = ctx.createBiquadFilter();
  const env = ctx.createGain();
  src.buffer = noise;
  hp.type = 'highpass'; hp.frequency.value = 7000;
  env.gain.setValueAtTime(0.06, at);
  env.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
  src.connect(hp).connect(env).connect(out);
  src.start(at); src.stop(at + 0.06);
}

function kickHit(ctx: AudioContext, out: AudioNode, at: number): void {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.frequency.setValueAtTime(110, at);
  osc.frequency.exponentialRampToValueAtTime(45, at + 0.18);
  env.gain.setValueAtTime(0.5, at);
  env.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
  osc.connect(env).connect(out);
  osc.start(at); osc.stop(at + 0.3);
}

/** Schedules one bar starting at `at`. */
function scheduleBar(ctx: AudioContext, out: AudioNode, pad: AudioNode, p: BedPattern, bar: number, at: number, noise: AudioBuffer): void {
  const chord = p.chords[bar % p.chords.length];
  const step = stepSec(p.bpm);
  const barSec = step * 16;
  for (const n of chord) tone(ctx, pad, { hz: midiHz(n), at, dur: barSec * 1.05, type: 'triangle', level: 0.09, attack: Math.min(0.8, barSec / 3) });
  tone(ctx, out, { hz: midiHz(chord[0] - 24), at, dur: barSec * 0.9, type: 'sine', level: 0.18, attack: 0.05 });
  for (const s of p.arp) tone(ctx, pad, { hz: midiHz(arpNote(chord, s)), at: at + s * step, dur: step * 3, type: 'sine', level: 0.07, attack: 0.01 });
  for (const s of p.kick) kickHit(ctx, out, at + s * step);
  for (const s of p.hat) noiseHit(ctx, out, at + s * step, noise);
}

/**
 * Plays a bed into `out` until the returned stop is called. Bars are queued a
 * little ahead on the audio clock, so a busy page never makes it stutter.
 */
export function playBed(ctx: AudioContext, out: AudioNode, bed: MusicBed): () => void {
  const p = BED_PATTERNS[bed];
  const pad = ctx.createBiquadFilter();
  pad.type = 'lowpass'; pad.frequency.value = p.cutoff;
  pad.connect(out);
  const noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.1), ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const barSec = stepSec(p.bpm) * 16;
  let bar = 0;
  let next = ctx.currentTime + 0.1;
  const tick = () => {
    while (next < ctx.currentTime + barSec) { scheduleBar(ctx, out, pad, p, bar, next, noise); bar++; next += barSec; }
  };
  tick();
  const id = window.setInterval(tick, 250);
  return () => { window.clearInterval(id); pad.disconnect(); };
}
