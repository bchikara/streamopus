import crypto from 'crypto';
import { STUDIO_DEFAULT, STUDIO_ENGINE, decodeFilter, strengthKey, type CleanStrength } from '../cleanSound/chain';
import { TRUE_PEAK_DB, gainLimitFilter } from '../export/planAudio';
import { SAMPLE_RATE } from '../export/planTimeline';

/**
 * Audio enhance for a whole take (tracker `ai-audio-enhance`): one click in the
 * Library makes a finished, podcast-ready copy of the take's sound, and the
 * original files are never touched. Pure, no I/O (checked by
 * __checks__/enhance-plan.check.ts; run by render.ts, stored by store.ts).
 *
 * Local engine, per voice then the mix:
 * 1. Each person's voice through Studio sound at its default strength
 *    (services/cleanSound/studio.ts, the same chain the editor uses, so a copy
 *    the editor already made is reused): high-pass, RNNoise, hiss reduction,
 *    echo reduction, de-ess, voice EQ, a gentle compressor, then one fixed gain
 *    that puts every voice at the same loudness (VOICE_LUFS, -20). That gain is
 *    the level matching across speakers: a quiet guest and a loud host land
 *    within a dB of each other.
 * 2. The voices mixed (each file already starts at the take's start).
 * 3. The mix measured (EBU R128) and brought to the target with one fixed gain
 *    and a true-peak limiter at -1 dBTP (the export's own loudness step,
 *    export/planAudio.ts gainLimitFilter), so dynamics stay as recorded.
 *
 * Targets: -16 LUFS for podcasts (Apple Podcasts' and Auphonic's podcast
 * preset) and -14 LUFS for video platforms (YouTube and Spotify play back
 * at about -14). Both -1 dBTP.
 *
 * The "before" preview is the original voices mixed and brought to the same
 * target, so the comparison is the clean-up, not one side simply being louder
 * (the louder side of an A/B always sounds better).
 */

export type EnhanceTarget = 'podcast' | 'video';
export const TARGETS: Record<EnhanceTarget, { lufs: number; label: string }> = {
  podcast: { lufs: -16, label: 'Podcast' },
  video: { lufs: -14, label: 'Video' },
};
export const DEFAULT_TARGET: EnhanceTarget = 'podcast';
export const TRUE_PEAK = TRUE_PEAK_DB;
export const isTarget = (v: unknown): v is EnhanceTarget => v === 'podcast' || v === 'video';

/** The Studio sound strength each voice is cleaned at: its subtle default (60). */
export const VOICE_STRENGTH: CleanStrength = strengthKey(STUDIO_DEFAULT, 'studio');
/** Bumped whenever the processing changes, so renditions from an older engine are made again. */
export const ENHANCE_ENGINE = `enhance-1+${STUDIO_ENGINE}`;
/** A finished file is within this many LU of its target, or the gain is corrected once. */
export const TARGET_TOLERANCE_LU = 0.5;
/** Voices quieter than this (integrated) are silence and left out of the speaker spread. */
export const SILENT_LUFS = -60;

export interface VoiceSource { trackId: string; s3Key: string }

/** Which files (and which engine and provider) a rendition was made from: any change makes it stale. */
export function sourceSignature(voices: VoiceSource[], provider: string): string {
  const list = [...voices].sort((a, b) => a.trackId.localeCompare(b.trackId)).map((v) => `${v.trackId}:${v.s3Key}`);
  return crypto.createHash('sha256').update([ENHANCE_ENGINE, provider, ...list].join('|')).digest('hex').slice(0, 16);
}

export interface EnhanceKeys { master: string; after: string; before: string }
export function enhanceKeys(recordingId: string, target: EnhanceTarget, signature: string): EnhanceKeys {
  const base = `uploads/audio-enhance/${recordingId}/${target}-${signature}`;
  return { master: `${base}.flac`, after: `${base}-after.m4a`, before: `${base}-before.m4a` };
}

/** Input `i` decoded to mono 48 kHz from the take's start, labelled `v<i>`. */
const voiceIn = (i: number, leadSec: number): string => `[${i}:a:0]${decodeFilter(leadSec)}[v${i}]`;

/** Every input mixed at its own level into `[mix]` (no normalising: each voice keeps its gain). */
export function mixGraph(leads: number[]): string {
  if (leads.length === 0) throw new Error('nothing to mix');
  const ins = leads.map((lead, i) => voiceIn(i, lead));
  const labels = leads.map((_, i) => `[v${i}]`).join('');
  const mix = leads.length === 1 ? '[v0]anull[mix]' : `${labels}amix=inputs=${leads.length}:normalize=0:duration=longest:dropout_transition=0[mix]`;
  return [...ins, mix].join(';');
}

/** First pass: the mix's integrated loudness and true peak. */
export const measureMix = (leads: number[]): string => `${mixGraph(leads)};[mix]ebur128=peak=true[out]`;

/** One voice as recorded, for its loudness before the clean-up. */
export const measureVoice = (leadSec: number): string => `${voiceIn(0, leadSec)};[v0]ebur128=peak=true[out]`;

/** The gain that takes a measured mix to the target; silence is left alone. */
export function gainToTarget(integrated: number, targetLufs: number): number {
  if (!Number.isFinite(integrated) || integrated < SILENT_LUFS) return 0;
  return Math.round((targetLufs - integrated) * 100) / 100;
}

/** Second pass: the mix at the target, true peaks held under the ceiling, exactly the take's length. */
export function masterGraph(leads: number[], gainDb: number, totalSamples: number): string {
  return `${mixGraph(leads)};${gainLimitFilter(gainDb, TRUE_PEAK, totalSamples)}`;
}

/** The same level step on a file that is already one mixed track (a hosted result being corrected, or the master itself). */
export function levelGraph(gainDb: number, totalSamples: number): string {
  return `${voiceIn(0, 0)};[v0]anull[mix];${gainLimitFilter(gainDb, TRUE_PEAK, totalSamples)}`;
}

export const totalSamplesOf = (durationSec: number): number => Math.max(1, Math.round(durationSec * SAMPLE_RATE));

export interface SpeakerLevel { trackId: string; name: string; lufs: number }
export interface Loudness { lufs: number; truePeak: number }
export interface Measured {
  before: Loudness & { speakers: SpeakerLevel[] };
  after: Loudness & { speakers: SpeakerLevel[] };
}

/** How far apart the speakers are (dB, loudest minus quietest); silent voices and a single voice give 0. */
export function speakerSpread(speakers: SpeakerLevel[]): number {
  const heard = speakers.map((s) => s.lufs).filter((l) => Number.isFinite(l) && l >= SILENT_LUFS);
  if (heard.length < 2) return 0;
  return Math.round((Math.max(...heard) - Math.min(...heard)) * 10) / 10;
}

/** The finished file needs one more gain step when it landed off target and there is room to move. */
export function correction(measured: number, targetLufs: number): number {
  const off = targetLufs - measured;
  return Number.isFinite(off) && Math.abs(off) > TARGET_TOLERANCE_LU && measured >= SILENT_LUFS ? Math.round(off * 100) / 100 : 0;
}
