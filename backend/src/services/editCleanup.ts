import mongoose from 'mongoose';
import { Track } from '../models/Track';
import { Transcript } from '../models/Transcript';
import { buildEditSource, type OwnedRecording } from './editSource';
import { peaksFor, type PeaksTrack } from './trackPeaks';
import { FILLER_LANGS, findFillers, findSilences, type CleanupWord, type Filler, type Silence } from '../utils/cleanupDetect';
import { logger } from '../utils/logger';

/**
 * Clean-up suggestions for a take (GET /api/edits/:id/cleanup): filler words
 * and repeats from the transcript, silences from each person's cached
 * waveform (services/trackPeaks.ts, 10 ms peaks) with the transcript as a
 * second opinion. Nothing is decoded here, so a two-hour take answers in
 * tens of milliseconds once its waveforms exist; until then the answer is
 * "preparing" and the editor asks again.
 */

export interface CleanupAsk { fillers: boolean; silences: boolean; hedges: boolean; minSilence: number; keep: number }
export type CleanupAnswer =
  | { status: 'preparing' }
  | { status: 'ready'; fillers: Filler[]; silences: Silence[]; language: string | null; /** False when the take's language has no filler list yet. */ fillersSupported: boolean; /** False when no track's sound could be read. */ silencesSupported: boolean };

/** The sound to listen to for each person: their own audio file, else the sound in their picture; the mixed program when nobody has either. */
async function soundTracks(recording: OwnedRecording): Promise<{ tracks: PeaksTrack[]; duration: number }> {
  const source = await buildEditSource(recording);
  const ids = source.people.map((p) => p.audio?.trackId ?? p.video?.trackId).filter((id): id is string => Boolean(id));
  if (ids.length === 0 && source.program) ids.push(source.program.trackId);
  const tracks = await Track.find({ _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } }).select('recordingId s3Key format').lean<PeaksTrack[]>();
  return { tracks, duration: source.duration };
}

const toBytes = (peaks: number[]): Uint8Array => {
  const out = new Uint8Array(peaks.length);
  for (let i = 0; i < peaks.length; i++) out[i] = Math.round(peaks[i] * 255);
  return out;
};

/** Every person's peaks, 'preparing' while any is still being drawn. Tracks with no sound are left out; ones that failed are logged and left out. */
async function allPeaks(tracks: PeaksTrack[]): Promise<Uint8Array[] | 'preparing'> {
  const results = await Promise.all(tracks.map((t) => peaksFor(t, 100)));
  if (results.some((r) => r.status === 'preparing')) return 'preparing';
  const out: Uint8Array[] = [];
  results.forEach((r, i) => {
    if (r.status === 'ready') out.push(toBytes(r.peaks));
    else if (r.status === 'error') logger.warn('Cleanup: a track waveform could not be read', { trackId: String(tracks[i]._id) });
  });
  return out;
}

export async function cleanupFor(recording: OwnedRecording, ask: CleanupAsk): Promise<CleanupAnswer> {
  const started = Date.now();
  const transcript = await Transcript.findOne({ recordingId: recording._id }).select('language words').lean<{ language?: string; words?: CleanupWord[] }>();
  const words = transcript?.words ?? [];
  const language = transcript?.language ?? null;
  const fillersSupported = Boolean(language && FILLER_LANGS.test(language));

  let silences: Silence[] = [];
  let silencesSupported = false;
  if (ask.silences) {
    const { tracks, duration } = await soundTracks(recording);
    const peaks = await allPeaks(tracks);
    if (peaks === 'preparing') return { status: 'preparing' };
    silencesSupported = peaks.length > 0;
    if (silencesSupported) silences = findSilences(peaks, words, { minSilence: ask.minSilence, keep: ask.keep, duration });
  }
  const fillers = ask.fillers && fillersSupported ? findFillers(words, { hedges: ask.hedges }) : [];
  logger.info('Cleanup suggestions', { recordingId: String(recording._id), ms: Date.now() - started, words: words.length, fillers: fillers.length, silences: silences.length });
  return { status: 'ready', fillers, silences, language, fillersSupported, silencesSupported };
}
