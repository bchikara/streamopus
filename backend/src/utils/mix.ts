/**
 * A person's mix (pan, a three-band EQ, a compressor) and how deep the music goes under speech. One
 * set of numbers for the preview and the export, so both hear the same thing: the EQ bands are
 * biquads with the export's own coefficients (IIRFilterNode in the preview, ffmpeg `biquad` in the
 * export), the compressor is ffmpeg `acompressor` line for line (an AudioWorklet in the preview), the
 * pan is the Web Audio StereoPannerNode law written as ffmpeg `pan` gains, and the ducking depth is
 * ffmpeg `sidechaincompress` with a stronger key and a dry/wet mix the preview's ducker runs too.
 *
 * Research (2026-11-24): Premiere's Essential Sound (Dialogue: EQ presets by name, a compressor with
 * a light-to-strong amount, Reduce Rumble), Descript's track controls (pan, solo, Studio Sound's
 * amount), Riverside's editor (per-track volume, pan, music auto-ducking with a depth), Audacity's
 * Bass and Treble. Users pick named presets and a single amount, so the EQ is three bands with three
 * presets and the compressor is Off / Light / Medium / Strong.
 *
 * Order (both sides): the person's voice EQ and gate (voiceFx.ts), then this EQ, then the compressor,
 * on their own sound before their volume; the pan after their volume, as the stereo mix is summed.
 * Absent settings change nothing, so an edit without them sounds exactly as before.
 *
 * Copied word for word from frontend/lib/edit/mix.ts; frontend lib/edit/__checks__/mix.check.mjs holds both to
 * the same text and the maths to ffmpeg itself.
 */

import { bandCoeffs, type Band, type Coeffs } from './voiceFx';

export type CompPreset = 'light' | 'medium' | 'strong';
export type MixBand = 'low' | 'mid' | 'high';
export type MixEqPreset = 'warm' | 'clear' | 'rumble';
/** Gains in dB per band, -12..12; a band at 0 is left out. */
export type MixEq = Partial<Record<MixBand, number>>;
/** `pan` -1 (left) .. 1 (right). Every field is absent when it is at its default. */
export interface PersonMix { pan?: number; eq?: MixEq; comp?: CompPreset }

export const MIX_BANDS: MixBand[] = ['low', 'mid', 'high'];
export const EQ_LIMIT_DB = 12;
export const BAND_SHAPE: Record<MixBand, Omit<Band, 'gain'> & { label: string }> = {
  low: { type: 'lowshelf', f: 120, q: 0.7071, label: 'Low' },
  mid: { type: 'peaking', f: 1500, q: 0.9, label: 'Mid' },
  high: { type: 'highshelf', f: 6000, q: 0.7071, label: 'High' },
};
export const MIX_EQ_PRESETS: Record<MixEqPreset, { label: string; hint: string; eq: MixEq }> = {
  warm: { label: 'Warm voice', hint: 'Fuller lows, softer top', eq: { low: 4, mid: -1, high: -2 } },
  clear: { label: 'Clear voice', hint: 'Less boom, more presence and air', eq: { low: -3, mid: 3, high: 4 } },
  rumble: { label: 'Reduce rumble', hint: 'Turns down traffic, air conditioning and desk thumps', eq: { low: -10 } },
};
export const MIX_EQ_PRESET_IDS: MixEqPreset[] = ['warm', 'clear', 'rumble'];

export const COMP_PRESETS: CompPreset[] = ['light', 'medium', 'strong'];
/** acompressor settings: threshold and makeup linear, times in ms, ffmpeg's default knee. */
export const COMP: Record<CompPreset, { label: string; threshold: number; ratio: number; attackMs: number; releaseMs: number; makeup: number; knee: number }> = {
  light: { label: 'Light', threshold: 0.125, ratio: 2, attackMs: 20, releaseMs: 250, makeup: 1.2589, knee: 2.82843 },
  medium: { label: 'Medium', threshold: 0.0631, ratio: 3, attackMs: 10, releaseMs: 200, makeup: 1.5849, knee: 2.82843 },
  strong: { label: 'Strong', threshold: 0.0316, ratio: 6, attackMs: 5, releaseMs: 150, makeup: 1.9953, knee: 2.82843 },
};

/** The ducking every edit had before a depth could be chosen (and still has without one). */
export const DUCK_AUTO = { threshold: 0.02, ratio: 8, attackMs: 40, releaseMs: 600, knee: 2.82843, levelSc: 1, mix: 1 } as const;
export const DUCK_DEPTHS = [6, 9, 12, 18, 24];
export const DUCK_MIN_DB = 3;
export const DUCK_MAX_DB = 24;
/** The speech level (dBFS RMS) a chosen depth is tuned for; louder speech ducks a little deeper. */
const DUCK_SPEECH_DB = -20;
const DUCK_KEY_GAIN = 4;
const DUCK_RATIO = 20;

export type DuckParams = { threshold: number; ratio: number; attackMs: number; releaseMs: number; knee: number; levelSc: number; mix: number };

/**
 * The ducker's settings for a depth in dB (absent: the automatic ducking as it always was). With a
 * depth the key is raised 12 dB and squeezed hard, so under speech the wet signal is nearly silent;
 * the dry share `1 - mix` then sets how far the music goes down: mix*g + (1-mix) = 10^(-depth/20) at
 * the typical speech level.
 */
export function duckParams(depthDb?: number): DuckParams {
  if (typeof depthDb !== 'number') return { ...DUCK_AUTO };
  const target = 10 ** (-Math.min(DUCK_MAX_DB, Math.max(DUCK_MIN_DB, depthDb)) / 20);
  const overDb = DUCK_SPEECH_DB + 20 * Math.log10(DUCK_KEY_GAIN) - 20 * Math.log10(DUCK_AUTO.threshold);
  const g = 10 ** ((-overDb * (1 - 1 / DUCK_RATIO)) / 20);
  const mix = Math.min(1, Math.max(0, (1 - target) / (1 - g)));
  return { ...DUCK_AUTO, ratio: DUCK_RATIO, levelSc: DUCK_KEY_GAIN, mix: Math.round(mix * 1e6) / 1e6 };
}

/** The export's ducking filter options; the automatic one is written exactly as it always was. */
export function duckOptions(depthDb?: number): string {
  const p = duckParams(depthDb);
  const base = `threshold=${p.threshold}:ratio=${p.ratio}:attack=${p.attackMs}:release=${p.releaseMs}`;
  return typeof depthDb === 'number' ? `${base}:level_sc=${p.levelSc}:mix=${p.mix}` : base;
}

/**
 * The Web Audio StereoPannerNode law for a stereo input, as four gains: left out = ll*L + rl*R,
 * right out = lr*L + rr*R. Centre is L and R as they are.
 */
export function panGains(pan: number): { ll: number; rl: number; lr: number; rr: number } {
  const p = Math.min(1, Math.max(-1, pan));
  const x = (p <= 0 ? p + 1 : p) * (Math.PI / 2);
  const gl = Math.cos(x);
  const gr = Math.sin(x);
  return p <= 0 ? { ll: 1, rl: gl, lr: 0, rr: gr } : { ll: gl, rl: 0, lr: gr, rr: 1 };
}

const n6 = (n: number) => Number(n.toPrecision(12)).toString();
const clean = (v: number) => (Math.abs(v) < 1e-12 ? 0 : v);

/** The export's pan for a stereo stream: ffmpeg `pan` with the StereoPannerNode gains; empty at centre. */
export function panFilter(pan: number | undefined): string {
  if (!pan) return '';
  const g = panGains(pan);
  const side = (a: number, b: number) => [a ? `${n6(clean(a))}*c0` : '', b ? `${n6(clean(b))}*c1` : ''].filter(Boolean).join('+') || '0*c0';
  return `pan=stereo|c0=${side(g.ll, g.rl)}|c1=${side(g.lr, g.rr)}`;
}

/** The EQ bands that change anything, in order low, mid, high. */
export function mixBands(eq: MixEq | undefined): Band[] {
  if (!eq) return [];
  return MIX_BANDS.filter((b) => typeof eq[b] === 'number' && eq[b] !== 0).map((b) => {
    const { label: _label, ...shape } = BAND_SHAPE[b];
    return { ...shape, gain: eq[b] as number };
  });
}

export const mixEqCoeffs = (eq: MixEq | undefined, sampleRate: number): Coeffs[] => mixBands(eq).map((b) => bandCoeffs(b, sampleRate));

/** The preset an EQ matches exactly, if any. */
export function eqPresetOf(eq: MixEq | undefined): MixEqPreset | null {
  const flat = (e: MixEq | undefined) => MIX_BANDS.map((b) => e?.[b] ?? 0).join(',');
  return MIX_EQ_PRESET_IDS.find((id) => flat(MIX_EQ_PRESETS[id].eq) === flat(eq)) ?? null;
}

/**
 * ffmpeg's acompressor (libavfilter/af_sidechaincompress.c: RMS detection, channels averaged) line for
 * line, for the preview. Returns a function that compresses one block in place, all channels, and
 * writes each sample's gain to `gains` when given. Self-contained (no outer names) because its source
 * text is also sent to the audio thread.
 */
export function createCompressor(sampleRate: number, threshold: number, ratio: number, attackMs: number, releaseMs: number, knee: number, makeup: number) {
  const thres = Math.log(threshold);
  const linKneeStart = threshold / Math.sqrt(knee);
  const adjKneeStart = linKneeStart * linKneeStart;
  const kneeStart = Math.log(linKneeStart);
  const kneeStop = Math.log(threshold * Math.sqrt(knee));
  const attackCoeff = Math.min(1, 1 / ((attackMs * sampleRate) / 4000));
  const releaseCoeff = Math.min(1, 1 / ((releaseMs * sampleRate) / 4000));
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
  const outputGain = (level: number) => {
    const slope = Math.log(level) * 0.5;
    let gain = (slope - thres) / ratio + thres;
    if (knee > 1 && slope < kneeStop) gain = hermite(slope, kneeStart, kneeStop, kneeStart, (kneeStop - thres) / ratio + thres, 1, 1 / ratio);
    return Math.exp(gain - slope);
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
      const g = linSlope > 0 && linSlope > adjKneeStart ? outputGain(linSlope) : 1;
      for (let k = 0; k < c; k++) chs[k][i] *= g * makeup;
      if (gains) gains[i] = g;
    }
  };
}

/** The export's filters for a person's EQ and compressor (ffmpeg `biquad` per band, then `acompressor`). Empty when there is nothing to do. */
export function mixFilter(mix: PersonMix | undefined, sampleRate: number): string {
  if (!mix) return '';
  const parts = mixEqCoeffs(mix.eq, sampleRate).map(({ b, a }) => `biquad=b0=${n6(b[0])}:b1=${n6(b[1])}:b2=${n6(b[2])}:a0=1:a1=${n6(a[1])}:a2=${n6(a[2])}:r=f64`);
  if (mix.comp) {
    const c = COMP[mix.comp];
    parts.push(`acompressor=threshold=${c.threshold}:ratio=${c.ratio}:attack=${c.attackMs}:release=${c.releaseMs}:makeup=${c.makeup}:knee=${c.knee}:detection=rms:link=average`);
  }
  return parts.join(',');
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A person's mix as stored: pan to 0.01, gains to 0.5 dB and their limits, known presets, defaults left out; undefined when nothing is set. */
export function sanitizeMix(raw: unknown): PersonMix | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: PersonMix = {};
  if (finite(r.pan)) { const pan = Math.round(Math.min(1, Math.max(-1, r.pan)) * 100) / 100; if (pan !== 0) out.pan = pan; }
  if (r.eq && typeof r.eq === 'object' && !Array.isArray(r.eq)) {
    const e = r.eq as Record<string, unknown>;
    const eq: MixEq = {};
    for (const b of MIX_BANDS) {
      const v = e[b];
      if (!finite(v)) continue;
      const db = Math.round(Math.min(EQ_LIMIT_DB, Math.max(-EQ_LIMIT_DB, v)) * 2) / 2;
      if (db !== 0) eq[b] = db;
    }
    if (Object.keys(eq).length) out.eq = eq;
  }
  if (COMP_PRESETS.includes(r.comp as CompPreset)) out.comp = r.comp as CompPreset;
  return Object.keys(out).length ? out : undefined;
}

/** A ducking depth as stored: whole dB within its range; undefined for the automatic ducking. */
export function sanitizeDuckDb(raw: unknown): number | undefined {
  return finite(raw) ? Math.round(Math.min(DUCK_MAX_DB, Math.max(DUCK_MIN_DB, raw))) : undefined;
}

/** True when the EQ or the compressor changes the person's own sound. */
export const hasMixFx = (mix: PersonMix | undefined): mix is PersonMix => Boolean(mix && (mixBands(mix.eq).length || mix.comp));
