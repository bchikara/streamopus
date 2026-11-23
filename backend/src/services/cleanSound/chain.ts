import path from 'path';
import type { CleanStrength } from '../../models/CleanSound';

/**
 * Sound clean-up: the processing itself, as ffmpeg filters. Pure, no I/O
 * (checked by __checks__/clean-chain.check.ts).
 *
 * Chosen by measurement on 2026-11-23: two synthetic voices (macOS `say`)
 * at a home-mic level (-23 dBFS speech) with fan noise (-50 and -40 dBFS),
 * a very loud fan (-34), mains hum (-48), hiss (-55), room echo (RT60 0.55 s)
 * and all at once, measured for the noise floor between sentences, speech
 * level, log-spectral distance on clean speech and Whisper word error rate.
 * Noise floor between sentences, original -> light / strong (dBFS):
 * fan -50 -> -60 / -67, loud fan -40 -> -53 / -61, very loud -34 -> -48 / -59,
 * hum -48 -> -61 / -66, hiss -55 -> -58 / -66, everything -45 -> -58 / -64.
 * Speech level within 1.2 dB; Whisper word error 0-5% before and after (the
 * synthetic voices are easy for it, so this shows no harm, not a gain);
 * clean speech: same level, 1.0 / 1.4 dB log-spectral distance.
 * In the editor (e2e/editor-clean-sound.spec.ts) speech over the noise floor
 * went from 31 to 44 dB in the preview and in the exported MP3.
 * Research: docs/editor/EDITOR_GAPS_RESEARCH.md 2.6 (what products offer):
 * 1. High-pass at 80 Hz: rumble, desk thumps and the 50/60 Hz hum
 *    fundamental, below any voice.
 * 2. RNNoise (ffmpeg `arnndn`) with the `bd` model, trained for voice
 *    (speech, laughter and other human sounds) against recording noise (fans,
 *    computers, air conditioning). It lowered the noise between sentences by
 *    15-24 dB with no change in Whisper's word accuracy and no change to clean
 *    speech; ffmpeg's FFT and non-local-means denoisers moved the same noise
 *    by 1-2 dB. `light` blends some of the original back (the 0-100% blend
 *    Riverside and Descript offer), which keeps a little of the room so
 *    voices do not sound sealed in; `strong` is the network's full output.
 *    `strong` adds ffmpeg's afftdn after it for the steady hiss RNNoise
 *    leaves (hiss 4 dB lower with RNNoise alone, 11 dB with both; clean
 *    speech changed by 1.4 dB log-spectral distance instead of 1.1).
 * 3. What the filters lag by (480 samples, 1680 for strong) is cut from the
 *    front, so the copy lines up with the picture and the original to the sample.
 * 4. Level: one fixed gain per voice towards VOICE_LUFS, never past the
 *    peak ceiling. No compressor or automatic leveller, so nothing pumps
 *    (EDITOR_GAPS_RESEARCH.md; users name pumping and "robotic" voices as
 *    the failure of over-processed clean-up). The export still brings the
 *    whole mix to its loudness target afterwards.
 *
 * The model file is `backend/assets/rnnoise/bd.rnnn` (296 KB, from
 * github.com/GregorR/rnnoise-models, beguiling-drafter-2018-08-30; that
 * repository states the trained models are not creative works and not
 * subject to copyright; see assets/rnnoise/SOURCE.txt).
 */

export type { CleanStrength };
export const STRENGTHS: readonly CleanStrength[] = ['light', 'strong'];
/** Bumped whenever the processing changes: copies made by an older engine are made again. */
export const CLEAN_ENGINE = 'clean-1';
export const CLEAN_RATE = 48000;
/** How far behind its input RNNoise's output is, in samples at 48 kHz (measured: exactly one 10 ms frame). */
export const RNNOISE_DELAY = 480;
/** The same for ffmpeg's afftdn (measured: 1200 samples, 25 ms). */
export const AFFTDN_DELAY = 1200;
/** `strong` only: what RNNoise leaves of steady broadband hiss, taken down further by spectral subtraction with noise tracking (hiss -59 to -66 dB in the measurements). */
const RESIDUAL = 'afftdn=nr=12:nf=-60:tn=1';
/** How much of the cleaned voice is heard; the rest is the original. */
export const WET: Record<CleanStrength, number> = { light: 0.85, strong: 1 };
export const HIGHPASS_HZ = 80;
/** Where each voice's level is set (integrated loudness, LUFS). Quieter than the export targets, so the export's own gain stays small. */
export const VOICE_LUFS = -20;
/** A voice is never raised so far that its loudest peak passes this (dBTP). */
export const VOICE_PEAK = -1;
/** Limits on the level gain, dB: a voice that is nearly silent is not blown up into noise. */
export const MAX_RAISE_DB = 15;
export const MAX_LOWER_DB = -15;

export const MODEL_PATH = path.resolve(__dirname, '../../../assets/rnnoise/bd.rnnn');

/** A path inside a filter argument: ffmpeg's filter parser needs `\`, `'` and `:` escaped. */
export const filterPath = (p: string): string => p.replace(/\\/g, '/').replace(/'/g, "\\'").replace(/:/g, '\\:');

/**
 * The clean-up filter for a mono 48 kHz stream that starts at the take's
 * start. The front is cut to undo the filters' delay and the same length is
 * padded at the end, so the copy is never shorter than its input.
 */
export function cleanFilter(strength: CleanStrength, modelPath = MODEL_PATH): string {
  const wet = WET[strength];
  const delay = cleanDelay(strength);
  return [
    `highpass=f=${HIGHPASS_HZ}`,
    `arnndn=m=${filterPath(modelPath)}${wet < 1 ? `:mix=${wet}` : ''}`,
    ...(strength === 'strong' ? [RESIDUAL] : []),
    `atrim=start_sample=${delay}`,
    'asetpts=PTS-STARTPTS',
    `apad=pad_len=${delay}`,
  ].join(',');
}

/** Samples the clean-up filters delay the sound by, cut from the front of the copy. */
export const cleanDelay = (strength: CleanStrength): number => RNNOISE_DELAY + (strength === 'strong' ? AFFTDN_DELAY : 0);

/**
 * The input side: the person's sound decoded the way the export decodes it
 * (services/export/renderAudio.ts slicePerson), first sample at time zero
 * and `leadSec` of silence in front when the file's sound starts late, made
 * mono at 48 kHz.
 */
export function decodeFilter(leadSec: number): string {
  const lead = Math.round(Math.max(0, leadSec) * CLEAN_RATE);
  return [`aresample=${CLEAN_RATE}:async=1000`, ...(lead > 0 ? [`adelay=${lead}S:all=1`] : []), 'aformat=sample_fmts=fltp:channel_layouts=mono'].join(',');
}

/**
 * The fixed gain (dB) that brings a cleaned voice towards VOICE_LUFS without
 * its peak passing VOICE_PEAK. Silence, or a voice too quiet to measure,
 * is left alone.
 */
export function levelGain(lufs: number, truePeak: number): number {
  if (!Number.isFinite(lufs) || lufs < -60) return 0;
  const toTarget = VOICE_LUFS - lufs;
  const headroom = Number.isFinite(truePeak) ? VOICE_PEAK - truePeak : 0;
  const gain = Math.min(toTarget, headroom);
  return Math.round(Math.min(MAX_RAISE_DB, Math.max(MAX_LOWER_DB, gain)) * 100) / 100;
}

export const isStrength = (v: unknown): v is CleanStrength => v === 'light' || v === 'strong';

/** Where a copy is stored: one folder per track, named by strength and engine, so a new engine never reads an old file. */
export const cleanKeys = (trackId: string, strength: CleanStrength): { key: string; previewKey: string } => ({
  key: `uploads/clean-sound/${trackId}/${strength}-${CLEAN_ENGINE}.flac`,
  previewKey: `uploads/clean-sound/${trackId}/${strength}-${CLEAN_ENGINE}.m4a`,
});

/** The row is a finished copy of this file made by this engine. */
export function isCurrent(row: { status: string; engine: string; sourceKey: string; key?: string } | null | undefined, sourceKey: string): boolean {
  return Boolean(row && row.status === 'ready' && row.engine === CLEAN_ENGINE && row.sourceKey === sourceKey && row.key);
}

/** The strength an edit asks for (`audio.enhanceLevel`); light when it says nothing. */
export const cleanStrengthOf = (audio: { enhanceLevel?: unknown }): CleanStrength => (isStrength(audio.enhanceLevel) ? audio.enhanceLevel : 'light');
