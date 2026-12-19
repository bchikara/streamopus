import path from 'path';
import type { CleanStrength } from '../../models/CleanSound';
import { cleanAmount, type VoiceFx } from '../../utils/voiceFx';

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
/**
 * Strength is an amount, 10..100 in tens (the editor's slider). 40 is the old `light` and 80 the old
 * `strong`, made exactly as before and stored under those names, so copies already made are used as
 * they are and old edits sound the same. Up to 60 the amount raises how much of RNNoise's output is
 * heard (the rest is the original); from 70 the afftdn residual pass joins and grows by 6 dB a step.
 */
export const CLEAN_AMOUNTS: readonly number[] = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
export const LIGHT_AMOUNT = 40;
export const STRONG_AMOUNT = 80;
const LEVELS: Record<number, { wet: number; nr: number }> = {
  10: { wet: 0.2, nr: 0 }, 20: { wet: 0.45, nr: 0 }, 30: { wet: 0.65, nr: 0 }, 40: { wet: 0.85, nr: 0 }, 50: { wet: 0.95, nr: 0 },
  60: { wet: 1, nr: 0 }, 70: { wet: 1, nr: 6 }, 80: { wet: 1, nr: 12 }, 90: { wet: 1, nr: 18 }, 100: { wet: 1, nr: 24 },
};
/**
 * Which processing an edit asks for: `clean` is noise removal only (this file's chain); `studio` is
 * Studio sound, the fuller chain over the same steps (studio.ts): noise removal, echo, de-ess, voice
 * EQ, a gentle compressor and the level, blended with the original by the strength.
 */
export type CleanMode = 'clean' | 'studio';
/** Studio sound's strength when the edit has not set one: subtle, since users distrust over-processed voices. */
export const STUDIO_DEFAULT = 60;
/** The stored name of an amount: `light`, `strong`, else `a<amount>`; Studio sound is `s<amount>`. */
export const strengthKey = (amount: number, mode: CleanMode = 'clean'): CleanStrength =>
  (mode === 'studio' ? `s${amount}` : amount === LIGHT_AMOUNT ? 'light' : amount === STRONG_AMOUNT ? 'strong' : `a${amount}`);
export function amountOfStrength(strength: CleanStrength): number {
  if (strength === 'light') return LIGHT_AMOUNT;
  if (strength === 'strong') return STRONG_AMOUNT;
  return Number(strength.slice(1));
}
export const isStudio = (strength: CleanStrength): boolean => strength.startsWith('s') && strength !== 'strong';
const levelOf = (strength: CleanStrength): { wet: number; nr: number } => LEVELS[amountOfStrength(strength)] ?? LEVELS[LIGHT_AMOUNT];
/** Bumped whenever the processing changes: copies made by an older engine are made again. */
export const CLEAN_ENGINE = 'clean-1';
/** The same for Studio sound (studio.ts). */
export const STUDIO_ENGINE = 'studio-1';
export const engineOf = (strength: CleanStrength): string => (isStudio(strength) ? STUDIO_ENGINE : CLEAN_ENGINE);
export const CLEAN_RATE = 48000;
/** How far behind its input RNNoise's output is, in samples at 48 kHz (measured: exactly one 10 ms frame). */
export const RNNOISE_DELAY = 480;
/** The same for ffmpeg's afftdn (measured: 1200 samples, 25 ms). */
export const AFFTDN_DELAY = 1200;
/** From 70: what RNNoise leaves of steady broadband hiss, taken down further by spectral subtraction with noise tracking (at 80, the old strong: hiss -59 to -66 dB in the measurements). */
const residual = (nr: number): string => `afftdn=nr=${nr}:nf=-60:tn=1`;
/** How much of the cleaned voice is heard at a strength; the rest is the original. */
export const wetOf = (strength: CleanStrength): number => levelOf(strength).wet;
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
  const { wet, nr } = levelOf(strength);
  const delay = cleanDelay(strength);
  return [
    `highpass=f=${HIGHPASS_HZ}`,
    `arnndn=m=${filterPath(modelPath)}${wet < 1 ? `:mix=${wet}` : ''}`,
    ...(nr > 0 ? [residual(nr)] : []),
    `atrim=start_sample=${delay}`,
    'asetpts=PTS-STARTPTS',
    `apad=pad_len=${delay}`,
  ].join(',');
}

/** Samples the clean-up filters delay the sound by, cut from the front of the copy. */
export const cleanDelay = (strength: CleanStrength): number => RNNOISE_DELAY + (levelOf(strength).nr > 0 ? AFFTDN_DELAY : 0);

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

export const isStrength = (v: unknown): v is CleanStrength =>
  v === 'light' || v === 'strong' || (typeof v === 'string' && /^[as]\d{2,3}$/.test(v) && CLEAN_AMOUNTS.includes(Number(v.slice(1)))
    && strengthKey(Number(v.slice(1)), v.startsWith('s') ? 'studio' : 'clean') === v);

/** Where a copy is stored: one folder per track, named by strength and engine (the settings), so a new engine never reads an old file. */
export const cleanKeys = (trackId: string, strength: CleanStrength): { key: string; previewKey: string } => ({
  key: `uploads/clean-sound/${trackId}/${strength}-${engineOf(strength)}.flac`,
  previewKey: `uploads/clean-sound/${trackId}/${strength}-${engineOf(strength)}.m4a`,
});

/** The row is a finished copy of this file made by the current engine for its kind (noise removal or Studio sound). */
export function isCurrent(row: { status: string; engine: string; sourceKey: string; key?: string } | null | undefined, sourceKey: string): boolean {
  return Boolean(row && row.status === 'ready' && (row.engine === CLEAN_ENGINE || row.engine === STUDIO_ENGINE) && row.sourceKey === sourceKey && row.key);
}

type AudioAsk = { enhanceLevel?: unknown; enhanceAmount?: unknown; enhanceMode?: unknown };
export const modeOf = (audio: AudioAsk): CleanMode => (audio.enhanceMode === 'studio' ? 'studio' : 'clean');

/** The edit's amount: `audio.enhanceAmount`, else Studio sound's default, else the old `enhanceLevel` (strong 80, light or nothing 40). 0 = as recorded. */
export const editCleanAmount = (audio: AudioAsk): number =>
  cleanAmount(audio.enhanceAmount) ?? (modeOf(audio) === 'studio' ? STUDIO_DEFAULT : audio.enhanceLevel === 'strong' ? STRONG_AMOUNT : LIGHT_AMOUNT);

/** The strength an edit asks for; light when it says nothing; null at 0 (as recorded, no copy). */
export const cleanStrengthOf = (audio: AudioAsk): CleanStrength | null => {
  const amount = editCleanAmount(audio);
  return amount > 0 ? strengthKey(amount, modeOf(audio)) : null;
};

/** The strength for one person: their own (`people[id].voice.clean`) when set, else the edit's; null at 0 (their sound as recorded). */
export function cleanStrengthFor(doc: { audio: AudioAsk; people: Record<string, { voice?: VoiceFx }> }, personId: string): CleanStrength | null {
  const amount = cleanAmount(doc.people[personId]?.voice?.clean) ?? editCleanAmount(doc.audio);
  return amount > 0 ? strengthKey(amount, modeOf(doc.audio)) : null;
}
