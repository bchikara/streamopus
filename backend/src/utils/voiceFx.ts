/**
 * A person's voice treatment: an EQ preset and a noise gate. One set of numbers for the preview
 * (Web Audio IIRFilterNode with these exact coefficients, and the gate below in an AudioWorklet)
 * and the export (ffmpeg `biquad` with the same coefficients, `agate` with the same settings), so
 * both hear the same thing.
 *
 * Research (2026-11-24): iMovie's equalizer presets (Voice Enhance, Hum Reduction, Bass/Treble
 * boost), Premiere's Essential Sound dialogue presets (Enhance Speech, Reduce Rumble, DeHum 50/60 Hz,
 * a "Make it warmer / brighter" pair), Auphonic's hum filter (finds 50 or 60 Hz and its harmonics)
 * and Descript's Studio Sound show the same handful of choices, by name and not by frequency. Users
 * pick by ear and complain when an EQ is a wall of knobs, so this offers five named presets.
 * Noise gates (Descript board, 151 votes; Audition and Riverside users): the complaint is chopped
 * word endings and breathing that pumps. So the gate here is gentle: it turns the room down by
 * GATE.rangeDb rather than to silence, opens in GATE.attackMs and lets go over GATE.releaseMs on a
 * smoothed (RMS) level, which keeps the tail of a word; the user sets only the threshold.
 *
 * Order (both sides): EQ first, so hum removal stops hum from holding the gate open, then the gate,
 * on the person's own sound before their volume, the clip volume and the mix.
 *
 * The export's word for word copy of frontend/lib/edit/voiceFx.ts (the preview's); the editor's
 * lib/edit/__checks__/voice-fx.check.mjs holds both to the same numbers and to ffmpeg itself.
 */

import { declickFilter, deessFilter, dereverbFilter, hasRepair, sanitizeRepair, type Repair } from './voiceRepair';

export type VoiceEq = 'boost' | 'warm' | 'bright' | 'hum50' | 'hum60';
/**
 * `gate`: the threshold in dBFS RMS, present when the gate is on. `deess`, `dereverb`, `declick`: repair
 * amounts 1..100 (voiceRepair.ts). `clean`: this person's sound clean-up strength, 0..100 in tens (0 = as recorded), used
 * instead of the edit's own when clean-up is on (services/cleanSound/chain.ts on the server).
 */
export interface VoiceFx extends Repair { eq?: VoiceEq; gate?: number; clean?: number }
export interface Band { type: 'highpass' | 'lowshelf' | 'highshelf' | 'peaking' | 'notch'; f: number; q: number; gain?: number }
/** Normalised biquad coefficients: b0..b2 over a0 = 1, a1, a2. */
export interface Coeffs { b: [number, number, number]; a: [number, number, number] }

export const VOICE_EQS: VoiceEq[] = ['boost', 'warm', 'bright', 'hum50', 'hum60'];
export const GATE_MIN_DB = -70;
export const GATE_MAX_DB = -20;
export const GATE_DEFAULT_DB = -50;
/** The gate: ffmpeg agate's model (downward expander on a smoothed level), as gentle as it still works. */
export const GATE = { ratio: 4, attackMs: 20, releaseMs: 150, knee: 2.82843, rangeDb: -30 } as const;
const HUM_Q = 25;

const hum = (f: number): Band[] => [1, 2, 3, 4].map((k) => ({ type: 'notch' as const, f: f * k, q: HUM_Q }));

export const EQ_PRESETS: Record<VoiceEq, { label: string; hint: string; bands: Band[] }> = {
  boost: { label: 'Voice boost', hint: 'Clearer speech: less rumble and boom, more presence', bands: [{ type: 'highpass', f: 80, q: 0.7071 }, { type: 'peaking', f: 250, q: 1, gain: -2 }, { type: 'peaking', f: 3000, q: 1, gain: 4 }] },
  warm: { label: 'Warm', hint: 'Fuller and softer, for a thin or harsh voice', bands: [{ type: 'highpass', f: 60, q: 0.7071 }, { type: 'lowshelf', f: 180, q: 0.7071, gain: 3 }, { type: 'highshelf', f: 7000, q: 0.7071, gain: -2 }] },
  bright: { label: 'Bright', hint: 'More air and detail, for a dull or muffled voice', bands: [{ type: 'highpass', f: 80, q: 0.7071 }, { type: 'peaking', f: 300, q: 1, gain: -2 }, { type: 'highshelf', f: 5000, q: 0.7071, gain: 4 }] },
  hum50: { label: 'Hum removal (50 Hz)', hint: 'Mains hum in Europe, Asia, Africa, Australia', bands: hum(50) },
  hum60: { label: 'Hum removal (60 Hz)', hint: 'Mains hum in the Americas, Korea, Taiwan', bands: hum(60) },
};

/** One band's coefficients at a sample rate (RBJ Audio EQ Cookbook). */
export function bandCoeffs(band: Band, sampleRate: number): Coeffs {
  const w0 = (2 * Math.PI * Math.min(band.f, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * band.q);
  const A = 10 ** ((band.gain ?? 0) / 40);
  const sq = 2 * Math.sqrt(A) * alpha;
  let b: number[];
  let a: number[];
  if (band.type === 'highpass') { b = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2]; a = [1 + alpha, -2 * cos, 1 - alpha]; }
  else if (band.type === 'notch') { b = [1, -2 * cos, 1]; a = [1 + alpha, -2 * cos, 1 - alpha]; }
  else if (band.type === 'peaking') { b = [1 + alpha * A, -2 * cos, 1 - alpha * A]; a = [1 + alpha / A, -2 * cos, 1 - alpha / A]; }
  else if (band.type === 'lowshelf') {
    b = [A * ((A + 1) - (A - 1) * cos + sq), 2 * A * ((A - 1) - (A + 1) * cos), A * ((A + 1) - (A - 1) * cos - sq)];
    a = [(A + 1) + (A - 1) * cos + sq, -2 * ((A - 1) + (A + 1) * cos), (A + 1) + (A - 1) * cos - sq];
  } else {
    b = [A * ((A + 1) + (A - 1) * cos + sq), -2 * A * ((A - 1) + (A + 1) * cos), A * ((A + 1) + (A - 1) * cos - sq)];
    a = [(A + 1) - (A - 1) * cos + sq, 2 * ((A - 1) - (A + 1) * cos), (A + 1) - (A - 1) * cos - sq];
  }
  return { b: [b[0] / a[0], b[1] / a[0], b[2] / a[0]], a: [1, a[1] / a[0], a[2] / a[0]] };
}

/** Every band of a preset at a sample rate, in order (empty for none). */
export const eqCoeffs = (eq: VoiceEq | undefined, sampleRate: number): Coeffs[] => (eq ? EQ_PRESETS[eq].bands.map((b) => bandCoeffs(b, sampleRate)) : []);

/** The gain in dB of a chain of biquads at frequency `f`. */
export function responseDb(chain: ReadonlyArray<Coeffs>, f: number, sampleRate: number): number {
  const w = (2 * Math.PI * f) / sampleRate;
  let db = 0;
  for (const { b, a } of chain) {
    const num = Math.hypot(b[0] + b[1] * Math.cos(w) + b[2] * Math.cos(2 * w), -(b[1] * Math.sin(w) + b[2] * Math.sin(2 * w)));
    const den = Math.hypot(a[0] + a[1] * Math.cos(w) + a[2] * Math.cos(2 * w), -(a[1] * Math.sin(w) + a[2] * Math.sin(2 * w)));
    db += 20 * Math.log10(Math.max(1e-12, num) / Math.max(1e-12, den));
  }
  return db;
}

/** The gate's settings for a threshold in dBFS, in agate's terms (linear threshold and range). */
export function gateParams(thresholdDb: number): { threshold: number; range: number; ratio: number; attackMs: number; releaseMs: number; knee: number } {
  const db = Math.min(GATE_MAX_DB, Math.max(GATE_MIN_DB, thresholdDb));
  return { threshold: 10 ** (db / 20), range: 10 ** (GATE.rangeDb / 20), ratio: GATE.ratio, attackMs: GATE.attackMs, releaseMs: GATE.releaseMs, knee: GATE.knee };
}

/**
 * ffmpeg's agate (libavfilter/af_agate.c: downward mode, RMS detection, channels averaged, makeup 1)
 * line for line, for the preview. Returns a function that gates one block in place, all channels,
 * and writes each sample's gain to `gains` when given. Self-contained (no outer names) because its
 * source text is also sent to the audio thread.
 */
export function createGate(sampleRate: number, threshold: number, ratio: number, attackMs: number, releaseMs: number, knee: number, range: number) {
  const linThres = threshold * threshold;
  const kneeSqrt = Math.sqrt(knee);
  const attackCoeff = Math.min(1, 1 / ((attackMs * sampleRate) / 4000));
  const releaseCoeff = Math.min(1, 1 / ((releaseMs * sampleRate) / 4000));
  const linKneeStop = linThres * kneeSqrt;
  const thres = Math.log(linThres);
  const kneeStart = Math.log(linThres / kneeSqrt);
  const kneeStop = Math.log(linKneeStop);
  let linSlope = 0;
  const hermite = (x: number, x0: number, x1: number, p0: number, p1: number, m0: number, m1: number) => {
    const width = x1 - x0;
    const t = (x - x0) / width;
    const mm0 = m0 * width;
    const mm1 = m1 * width;
    const ct2 = -3 * p0 - 2 * mm0 + 3 * p1 - mm1;
    const ct3 = 2 * p0 + mm0 - 2 * p1 + mm1;
    return ct3 * t * t * t + ct2 * t * t + mm0 * t + p0;
  };
  const outputGain = (lin: number) => {
    const slope = Math.log(lin);
    let gain = (slope - thres) * ratio + thres;
    if (knee > 1 && slope > kneeStart) gain = hermite(slope, kneeStart, kneeStop, (kneeStart - thres) * ratio + thres, kneeStop, ratio, 1);
    return Math.max(range, Math.exp(gain - slope));
  };
  return (chs: Float32Array[], n: number, gains?: Float32Array) => {
    const c = chs.length;
    if (c === 0) return;
    for (let i = 0; i < n; i++) {
      let level = 0;
      for (let k = 0; k < c; k++) level += Math.abs(chs[k][i]);
      level /= c;
      level *= level;
      linSlope += (level - linSlope) * (level > linSlope ? attackCoeff : releaseCoeff);
      const g = linSlope > 0 && linSlope < linKneeStop ? outputGain(linSlope) : 1;
      for (let k = 0; k < c; k++) chs[k][i] *= g;
      if (gains) gains[i] = g;
    }
  };
}

const n6 = (n: number) => Number(n.toPrecision(12)).toString();

/**
 * The export's filters for one person (ffmpeg): mouth clicks out (`adeclick`, export only), `biquad` per
 * band with these coefficients, the de-esser, echo reduction, then `agate`. Empty when there is nothing to do.
 */
export function voiceFilter(fx: VoiceFx | undefined, sampleRate: number): string {
  if (!fx) return '';
  const parts = typeof fx.declick === 'number' ? [declickFilter(fx.declick)] : [];
  parts.push(...eqCoeffs(fx.eq, sampleRate).map(({ b, a }) => `biquad=b0=${n6(b[0])}:b1=${n6(b[1])}:b2=${n6(b[2])}:a0=1:a1=${n6(a[1])}:a2=${n6(a[2])}:r=f64`));
  if (typeof fx.deess === 'number') parts.push(deessFilter(fx.deess, sampleRate));
  if (typeof fx.dereverb === 'number') parts.push(dereverbFilter(fx.dereverb, sampleRate));
  if (typeof fx.gate === 'number') {
    const g = gateParams(fx.gate);
    parts.push(`agate=threshold=${n6(g.threshold)}:range=${n6(g.range)}:ratio=${g.ratio}:attack=${g.attackMs}:release=${g.releaseMs}:knee=${g.knee}:detection=rms:link=average`);
  }
  return parts.join(',');
}

/** A clean-up strength as stored: 0..100 in tens (0 = as recorded, no processing); undefined for anything else. */
export const cleanAmount = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(100, Math.round(v / 10) * 10) : undefined);

/** A person's voice settings as stored: a known preset, a gate threshold held to its range, repair amounts, a clean-up strength, nothing else; undefined when none is set. */
export function sanitizeVoice(raw: unknown): VoiceFx | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: VoiceFx = { ...sanitizeRepair(r) };
  if (VOICE_EQS.includes(r.eq as VoiceEq)) out.eq = r.eq as VoiceEq;
  if (typeof r.gate === 'number' && Number.isFinite(r.gate)) out.gate = Math.round(Math.min(GATE_MAX_DB, Math.max(GATE_MIN_DB, r.gate)) * 10) / 10;
  const clean = cleanAmount(r.clean);
  if (clean !== undefined) out.clean = clean;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** True when the settings change the sound in the person's filters (the clean-up strength is the cleaned copy's business, not a filter). */
export const hasVoiceFx = (fx: VoiceFx | undefined): fx is VoiceFx => Boolean(fx && (fx.eq || typeof fx.gate === 'number' || hasRepair(fx)));
