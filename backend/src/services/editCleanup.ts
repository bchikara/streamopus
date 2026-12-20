import mongoose from 'mongoose';
import { Track } from '../models/Track';
import { Transcript } from '../models/Transcript';
import { buildEditSource, type EditSource, type OwnedRecording } from './editSource';
import { oneSource, type SourceViewer } from './editSources';
import { sourceActivity } from './editShots';
import { peaksFor, type PeaksTrack } from './trackPeaks';
import { FILLER_LANGS, findFillers, findSilences, type CleanupWord, type Filler, type Silence } from '../utils/cleanupDetect';
import { dropCrosstalk, findRetakes } from '../utils/retakeDetect';
import { findBoring } from '../utils/boringDetect';
import { logger } from '../utils/logger';

/**
 * Clean-up suggestions for an edit (GET /api/edits/:id/cleanup), for the
 * take and for every added take or file it plays from: filler words, repeats
 * and retakes from each one's transcript, silences from each one's cached
 * waveforms (services/trackPeaks.ts, 10 ms peaks) with the transcript as a
 * second opinion, and long pauses where the picture is still too
 * (utils/boringDetect.ts, from services/trackShots.ts). Every time is in the
 * source's own seconds and every word index in its own transcript; the
 * editor places them on its source axis (frontend lib/edit/smartTools.ts).
 * Nothing is decoded here once the waveforms exist; until then the answer is
 * "preparing" and the editor asks again. The picture analysis can take
 * longer: its part says 'preparing' on its own and holds nothing else up.
 */

export interface CleanupAsk {
  fillers: boolean; silences: boolean; hedges: boolean; minSilence: number; keep: number;
  retakes: boolean; boring: boolean; minBoring: number;
  /** Added sources (recording ids) to look at too; checked against the take's show. */
  sources: string[];
}
export type BoringState = 'ready' | 'preparing' | 'none';
export interface SourceFound {
  fillers: Filler[]; silences: Silence[]; boring: Silence[]; boringState: BoringState; language: string | null;
  /** False when the language has no filler list yet. */ fillersSupported: boolean;
  /** False when no track's sound could be read. */ silencesSupported: boolean;
}
export type CleanupAnswer = { status: 'preparing' } | ({ status: 'ready'; sources: Array<SourceFound & { id: string }> } & SourceFound);

/** The sound to listen to for each person: their own audio file, else the sound in their picture; the mixed program when nobody has either. */
export async function soundTracks(source: EditSource): Promise<PeaksTrack[]> {
  const ids = source.people.map((p) => p.audio?.trackId ?? p.video?.trackId).filter((id): id is string => Boolean(id));
  if (ids.length === 0 && source.program) ids.push(source.program.trackId);
  return Track.find({ _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } }).select('recordingId s3Key format').lean<PeaksTrack[]>();
}

const toBytes = (peaks: number[]): Uint8Array => {
  const out = new Uint8Array(peaks.length);
  for (let i = 0; i < peaks.length; i++) out[i] = Math.round(peaks[i] * 255);
  return out;
};

/** Every person's peaks, 'preparing' while any is still being drawn. Tracks with no sound are left out; ones that failed are logged and left out. */
export async function allPeaks(tracks: PeaksTrack[]): Promise<Uint8Array[] | 'preparing'> {
  const results = await Promise.all(tracks.map((t) => peaksFor(t, 100)));
  if (results.some((r) => r.status === 'preparing')) return 'preparing';
  const out: Uint8Array[] = [];
  results.forEach((r, i) => {
    if (r.status === 'ready') out.push(toBytes(r.peaks));
    else if (r.status === 'error') logger.warn('Cleanup: a track waveform could not be read', { trackId: String(tracks[i]._id) });
  });
  return out;
}

/** Fillers, repeats and retakes of one transcript, none of them inside somebody else's words. */
function wordItems(words: CleanupWord[], ask: CleanupAsk, supported: boolean): Filler[] {
  const fillers = ask.fillers && supported ? findFillers(words, { hedges: ask.hedges }) : [];
  const retakes = ask.retakes && supported ? findRetakes(words) : [];
  const taken = new Set(retakes.flatMap((r) => Array.from({ length: r.wordCount }, (_, k) => r.wordIndex + k)));
  // A filler inside a retake goes with it.
  const all = [...fillers.filter((f) => !taken.has(f.wordIndex)), ...retakes].sort((a, b) => a.start - b.start);
  return dropCrosstalk(all, words);
}

async function boringOf(source: EditSource, peaks: Uint8Array[], words: CleanupWord[], ask: CleanupAsk): Promise<{ boring: Silence[]; boringState: BoringState }> {
  if (!ask.boring || source.audioOnly || peaks.length === 0) return { boring: [], boringState: 'none' };
  const activity = await sourceActivity(source);
  if (activity.status !== 'ready') return { boring: [], boringState: activity.status };
  const quiet = findSilences(peaks, words, { minSilence: ask.minBoring, keep: 0, duration: source.duration });
  return { boring: findBoring(quiet, activity.tracks, { minBoring: ask.minBoring, keep: 0, duration: source.duration }), boringState: 'ready' };
}

async function cleanupSource(source: EditSource, ask: CleanupAsk): Promise<SourceFound | 'preparing'> {
  const transcript = await Transcript.findOne({ recordingId: source.recordingId }).select('language words').lean<{ language?: string; words?: CleanupWord[] }>();
  const words = transcript?.words ?? [];
  const language = transcript?.language ?? null;
  const fillersSupported = Boolean(language && FILLER_LANGS.test(language));

  let peaks: Uint8Array[] = [];
  if (ask.silences || ask.boring) {
    const made = await allPeaks(await soundTracks(source));
    if (made === 'preparing') return 'preparing';
    peaks = made;
  }
  const silencesSupported = peaks.length > 0;
  const silences = ask.silences && silencesSupported ? findSilences(peaks, words, { minSilence: ask.minSilence, keep: ask.keep, duration: source.duration }) : [];
  const { boring, boringState } = await boringOf(source, peaks, words, ask);
  return { fillers: wordItems(words, ask, fillersSupported), silences, boring, boringState, language, fillersSupported, silencesSupported };
}

export async function cleanupFor(recording: OwnedRecording, ask: CleanupAsk, viewer: SourceViewer): Promise<CleanupAnswer> {
  const started = Date.now();
  const added = (await Promise.all(ask.sources.map((id) => oneSource(recording, id, viewer)))).filter((s): s is EditSource => s !== null);
  const take = await buildEditSource(recording);
  const [main, ...rest] = await Promise.all([take, ...added].map((s) => cleanupSource(s, ask)));
  if (main === 'preparing' || rest.some((r) => r === 'preparing')) return { status: 'preparing' };
  const sources = rest.map((r, i) => ({ id: added[i].recordingId, ...(r as SourceFound) }));
  logger.info('Cleanup suggestions', { recordingId: String(recording._id), ms: Date.now() - started, sources: sources.length + 1, fillers: main.fillers.length, silences: main.silences.length, boring: main.boring.length });
  return { status: 'ready', ...main, sources };
}
