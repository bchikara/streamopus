import crypto from 'node:crypto';
import mongoose from 'mongoose';
import Marker from '../models/Marker';
import { Recording } from '../models/Project';
import { Transcript } from '../models/Transcript';
import { buildEditSource, type EditSource, type OwnedRecording } from './editSource';
import { oneSource } from './editSources';
import { allPeaks, soundTracks } from './editCleanup';
import { findRetakeGroups, type RetakeGroup } from '../utils/retakeFind';
import { findDull, type DullStretch } from '../utils/tightenFind';
import type { CleanupWord } from '../utils/cleanupDetect';
import { logger } from '../utils/logger';

/**
 * Find retakes and Tighten for an edit (GET /api/edits/:id/retakes): the
 * take's and every added source's transcript run through utils/retakeFind.ts
 * and utils/tightenFind.ts, with the take's K marks and, when they are
 * already drawn, the waveforms (services/trackPeaks.ts) as the sound levels.
 * No language model: the optional AI check is services/retakeRefine.ts.
 *
 * Cached per transcript version: the key is the transcript's id, its
 * updatedAt and word count, the marks, and whether the levels were known, so
 * a corrected word, a new mark or waveforms becoming ready all compute again.
 * A waveform still being drawn does not hold the answer up: levels say
 * 'preparing' and the editor asks again later.
 */

export type LevelsState = 'ready' | 'preparing' | 'none';
export interface SourceRetakes {
  retakes: RetakeGroup[]; dull: DullStretch[]; levels: LevelsState;
  /** Changes whenever the inputs do; the editor keeps choices (keep both, keeper) per version. */
  version: string;
  /** False when the source has no transcript yet. */
  hasWords: boolean;
}

const CACHE_MAX = 48;
const cache = new Map<string, SourceRetakes>();

function remember(key: string, value: SourceRetakes): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
}

/** The take's K marks, in seconds from its start (Marker is keyed by the take id, Recording.tempRecordingId). */
async function marksOf(recordingId: string): Promise<number[]> {
  const rec = await Recording.findById(recordingId).select('tempRecordingId').lean<{ tempRecordingId?: string }>();
  if (!rec?.tempRecordingId) return [];
  const rows = await Marker.find({ takeId: rec.tempRecordingId }).sort({ atMs: 1 }).select('atMs').lean<Array<{ atMs: number }>>();
  return rows.map((m) => m.atMs / 1000);
}

/** The loudest track per 10 ms frame, or the state when the waveforms are not there. */
async function levelsOf(source: EditSource): Promise<{ state: LevelsState; levels?: Uint8Array }> {
  if (source.still) return { state: 'none' };
  const peaks = await allPeaks(await soundTracks(source));
  if (peaks === 'preparing') return { state: 'preparing' };
  if (peaks.length === 0) return { state: 'none' };
  const length = Math.max(...peaks.map((p) => p.length));
  const out = new Uint8Array(length);
  for (const p of peaks) for (let i = 0; i < p.length; i++) if (p[i] > out[i]) out[i] = p[i];
  return { state: 'ready', levels: out };
}

interface TranscriptLean { _id: mongoose.Types.ObjectId; words?: CleanupWord[]; updatedAt?: Date }

export async function sourceRetakes(source: EditSource): Promise<SourceRetakes> {
  const [transcript, marks, sound] = await Promise.all([
    Transcript.findOne({ recordingId: source.recordingId }).select('words updatedAt').lean<TranscriptLean>(),
    marksOf(source.recordingId),
    levelsOf(source),
  ]);
  const words = transcript?.words ?? [];
  const raw = [source.recordingId, String(transcript?._id ?? ''), transcript?.updatedAt?.getTime() ?? 0, words.length, marks.join(','), sound.state].join('|');
  const version = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16);
  const hit = cache.get(version);
  if (hit) return hit;
  const made: SourceRetakes = {
    retakes: words.length ? findRetakeGroups(words, { marks }) : [],
    dull: words.length ? findDull(words, { duration: source.duration, levels: sound.levels }) : [],
    levels: sound.state, version, hasWords: words.length > 0,
  };
  remember(version, made);
  return made;
}

export interface RetakesAnswer { main: SourceRetakes; sources: Array<SourceRetakes & { id: string }> }

/** The take first, then every added source the caller named that belongs to the owner. */
export async function retakesFor(recording: OwnedRecording, sourceIds: string[]): Promise<RetakesAnswer> {
  const started = Date.now();
  const added = (await Promise.all(sourceIds.map((id) => oneSource(recording, id)))).filter((s): s is EditSource => s !== null);
  const take = await buildEditSource(recording);
  const [main, ...rest] = await Promise.all([take, ...added].map((s) => sourceRetakes(s)));
  logger.info('Retake suggestions', { recordingId: String(recording._id), ms: Date.now() - started, sources: added.length + 1, retakes: main.retakes.length, dull: main.dull.length });
  return { main, sources: rest.map((r, i) => ({ id: added[i].recordingId, ...r })) };
}

/** The words of one source, for the AI check. */
export async function wordsOf(recordingId: string): Promise<CleanupWord[]> {
  const t = await Transcript.findOne({ recordingId }).select('words').lean<{ words?: CleanupWord[] }>();
  return t?.words ?? [];
}
