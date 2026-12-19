import { bandCoeffs, type Band } from '../../utils/voiceFx';
import { deessFilter, dereverbFilter } from '../../utils/voiceRepair';
import { AFFTDN_DELAY, CLEAN_RATE, HIGHPASS_HZ, MAX_LOWER_DB, MAX_RAISE_DB, MODEL_PATH, RNNOISE_DELAY, VOICE_LUFS, amountOfStrength, decodeFilter, filterPath, type CleanStrength } from './chain';

/**
 * Studio sound: one switch that runs the whole voice chain, a preset over the
 * same steps the editor already has (noise removal from chain.ts, echo
 * reduction and de-ess from utils/voiceRepair.ts, EQ bands from
 * utils/voiceFx.ts), so nothing here is a second copy of a tool. Pure, no I/O
 * (checked by __checks__/studio-chain.check.ts; made by make.ts).
 *
 * Per voice, in order:
 * 1. Pre-gain: one fixed gain that brings the voice near VOICE_LUFS, so the
 *    compressor below works the same on a quiet and a loud recording.
 * 2. High-pass at 80 Hz (rumble, desk thumps, the hum fundamental).
 * 3. RNNoise (`arnndn`, the same `bd` model as noise removal), in full.
 * 4. afftdn at 10 dB for the steady hiss RNNoise leaves (gentle: noise
 *    removal's strong setting uses 12 and more).
 * 5. Echo reduction at 20 and de-ess at 30 (voiceRepair.ts amounts; the
 *    repair tools start at 40, so these sit under what a user would pick by hand).
 * 6. Voice EQ: +1.5 dB warmth at 180 Hz, -1.5 dB at 350 Hz (boxiness),
 *    +2.5 dB presence at 3.2 kHz. Smaller than the Voice boost preset.
 * 7. A gentle compressor: 2:1 over -26 dBFS RMS, 15 ms attack, 200 ms
 *    release, soft knee. On a voice at -20 LUFS that is 2-4 dB on the loud
 *    words and nothing in between them, so it does not pump.
 * 8. Blend with the original (lined up to the sample) by the Strength dial.
 * 9. The level: one fixed gain to VOICE_LUFS under the peak ceiling (the
 *    export then takes the whole mix to its own loudness target).
 *
 * Strength 0..100 is how much of the processed voice is heard: the original
 * share falls with the square of the dial (wet = 1 - (1 - s)^2), so the low
 * end of the dial moves quickly away from the noise and the top end changes
 * little (60, the default, is 84% processed: noise between sentences about
 * 16 dB lower even before RNNoise's own reduction is counted on the rest).
 * 0 is the original itself: no copy is made and the export reads the file as
 * recorded (chain.ts cleanStrengthFor answers null).
 */

export const STUDIO_NR = 10;
export const STUDIO_DEREVERB = 20;
export const STUDIO_DEESS = 30;
export const STUDIO_EQ: Band[] = [
  { type: 'lowshelf', f: 180, q: 0.7071, gain: 1.5 },
  { type: 'peaking', f: 350, q: 1, gain: -1.5 },
  { type: 'peaking', f: 3200, q: 0.9, gain: 2.5 },
];
export const STUDIO_COMP = { thresholdDb: -26, ratio: 2, attackMs: 15, releaseMs: 200, knee: 2.82843 } as const;
/** Samples RNNoise and afftdn delay the processed voice by: the original waits as long, and the blend is cut by it at the front. */
export const STUDIO_DELAY = RNNOISE_DELAY + AFFTDN_DELAY;

const round = (n: number, places: number) => Number(n.toFixed(places));
const num = (n: number) => Number(n.toPrecision(12)).toString();

/** How much of the processed voice is heard at a strength (0..1); the rest is the original. */
export function studioWet(amount: number): number {
  const s = Math.min(100, Math.max(0, amount)) / 100;
  return round(1 - (1 - s) ** 2, 4);
}

/** The pre-gain (dB) from the original's loudness: towards VOICE_LUFS, within the level limits; silence is left alone. */
export function preGain(lufs: number): number {
  if (!Number.isFinite(lufs) || lufs < -60) return 0;
  return round(Math.min(MAX_RAISE_DB, Math.max(MAX_LOWER_DB, VOICE_LUFS - lufs)), 2);
}

/** The voice EQ as ffmpeg biquads with the editor's own coefficients (voiceFx.ts bandCoeffs). */
export function studioEq(sampleRate = CLEAN_RATE): string {
  return STUDIO_EQ.map((band) => {
    const { b, a } = bandCoeffs(band, sampleRate);
    return `biquad=b0=${num(b[0])}:b1=${num(b[1])}:b2=${num(b[2])}:a0=1:a1=${num(a[1])}:a2=${num(a[2])}:r=f64`;
  }).join(',');
}

export function studioCompressor(): string {
  const c = STUDIO_COMP;
  return `acompressor=threshold=${num(10 ** (c.thresholdDb / 20))}:ratio=${c.ratio}:attack=${c.attackMs}:release=${c.releaseMs}:knee=${c.knee}:makeup=1:detection=rms:link=average`;
}

/** The processing on its own (steps 2-7), from one labelled input to one labelled output. */
export function studioProcess(from: string, to: string, modelPath = MODEL_PATH): string {
  return `[${from}]highpass=f=${HIGHPASS_HZ},arnndn=m=${filterPath(modelPath)},afftdn=nr=${STUDIO_NR}:nf=-60:tn=1,`
    + `${dereverbFilter(STUDIO_DEREVERB, CLEAN_RATE)},${deessFilter(STUDIO_DEESS, CLEAN_RATE)},${studioEq()},${studioCompressor()}[${to}]`;
}

export interface StudioGains { pre: number; level: number }

/**
 * The whole graph from the file's first sound stream to `[clean]`. `wet`
 * overrides the strength's blend (the check sets 0 to prove the original
 * comes out untouched and lined up). Without processing (wet 0) the
 * graph is still the same shape, so that proof is about this graph.
 */
export function studioGraph(leadSec: number, strength: CleanStrength, gains: StudioGains = { pre: 0, level: 0 }, opts: { wet?: number; modelPath?: string } = {}): string {
  const wet = opts.wet ?? studioWet(amountOfStrength(strength));
  const pre = gains.pre !== 0 ? `,volume=${gains.pre.toFixed(2)}dB` : '';
  const level = gains.level !== 0 ? `,volume=${gains.level.toFixed(2)}dB` : '';
  const d = STUDIO_DELAY;
  return `[0:a:0]${decodeFilter(leadSec)}${pre},asplit=2[sdry][swet];`
    + `[sdry]adelay=${d}S:all=1[sdly];${studioProcess('swet', 'sproc', opts.modelPath)};`
    + `[sdly][sproc]amix=inputs=2:weights='${round(1 - wet, 4)} ${wet}':normalize=0,`
    + `atrim=start_sample=${d},asetpts=PTS-STARTPTS,apad=pad_len=${d}${level}[clean]`;
}

/** The first pass: the original's loudness after the high-pass, for the pre-gain. */
export const measureGraph = (leadSec: number): string => `[0:a:0]${decodeFilter(leadSec)},highpass=f=${HIGHPASS_HZ},ebur128=peak=true[out]`;
