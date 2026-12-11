import mongoose from 'mongoose';
import { Track } from '../../models/Track';
import { TakeAvSignals } from '../../models/TakeAvSignals';
import { detectAudioEvents } from '../../utils/avDetect';
import { mergeEvents, type AvEvent } from '../../utils/avEvents';
import type { TrackAudio } from '../../utils/avFeatures';
import { detectMotion } from '../../utils/avMotion';
import { detectFastTalk, detectQuickTurns, type TimedWord } from '../../utils/avTalk';
import { getPresignedDownloadUrl } from '../r2Service';
import { streamService } from '../streamService';
import { logger } from '../../utils/logger';
import { analyseAudio, analyseVideo } from './analyse';
import { attemptSignal } from '../jobAttempt';

/**
 * The sound and picture moments of a take for clip detection
 * (queues/clipDetectionQueue.ts), measured once and kept (models/TakeAvSignals).
 *
 * What is read: each person's own sound (their mic, else their camera's
 * sound) so laughter and loudness are judged against that person and
 * talking over each other can be seen at all; each person's own camera for
 * their gestures and lean-ins. A take without per-person files (an added
 * file, an old take) is read from its mix: the program file or the one file.
 * Two files are read at a time.
 *
 * Plus two signals from the transcript's timing (utils/avTalk), worked out
 * fresh each time because they cost nothing.
 *
 * Never throws: a take that cannot be read is scored from its transcript
 * alone, which is what detection did before.
 */

export const AV_ENGINE = 'av-1';
const MAX_AUDIO = 6;
const MAX_VIDEO = 4;
const PARALLEL = 2;
const MIN_BUDGET_MS = 5 * 60 * 1000;
const MAX_BUDGET_MS = 45 * 60 * 1000;

export interface AvTrackRow {
  _id: mongoose.Types.ObjectId | string;
  participantId?: mongoose.Types.ObjectId | string;
  type: 'video' | 'audio';
  sourceType?: string;
  s3Key: string;
  hasAudio?: boolean;
}

export interface AvPick {
  audio: Array<{ track: AvTrackRow; person?: string }>;
  video: Array<{ track: AvTrackRow; kind: 'gesture' | 'motion' }>;
}

const withSound = (t: AvTrackRow) => t.type === 'audio' || t.hasAudio !== false;

/** Which files to listen to and look at (pure; tracks oldest first). */
export function pickAvTracks(tracks: AvTrackRow[]): AvPick {
  const personal = tracks.filter((t) => t.participantId && t.sourceType !== 'program');
  const people = Array.from(new Set(personal.map((t) => String(t.participantId))));
  const audio: AvPick['audio'] = [];
  const video: AvPick['video'] = [];
  for (const person of people) {
    const own = personal.filter((t) => String(t.participantId) === person);
    const sound = own.find((t) => t.type === 'audio' && t.sourceType === 'mic')
      ?? own.find((t) => t.type === 'video' && t.sourceType === 'camera' && withSound(t));
    if (sound) audio.push({ track: sound, person });
    const camera = own.find((t) => t.type === 'video' && t.sourceType === 'camera');
    if (camera) video.push({ track: camera, kind: 'gesture' });
  }
  const program = tracks.find((t) => t.sourceType === 'program');
  if (!audio.length) {
    const mix = (program && withSound(program) ? program : undefined) ?? tracks.find((t) => withSound(t) && t.sourceType !== 'screen');
    if (mix) audio.push({ track: mix });
  }
  if (!video.length) {
    const wide = (program?.type === 'video' ? program : undefined) ?? tracks.find((t) => t.type === 'video' && t.sourceType !== 'screen');
    if (wide) video.push({ track: wide, kind: 'motion' });
  }
  return { audio: audio.slice(0, MAX_AUDIO), video: video.slice(0, MAX_VIDEO) };
}

/** What the analysis read, so a changed file or engine makes the kept result stale. */
export function avSourceKey(pick: AvPick): string {
  const files = [...pick.audio.map((a) => `a:${String(a.track._id)}:${a.track.s3Key}`), ...pick.video.map((v) => `v:${String(v.track._id)}:${v.track.s3Key}`)];
  return `${AV_ENGINE}|${files.sort().join('|')}`;
}

/** Where ffmpeg reads a stored file: a signed storage address, or the local uploads folder for old tracks. */
async function inputFor(s3Key: string): Promise<string> {
  if ((await streamService.getR2FileInfo(s3Key)).exists) return getPresignedDownloadUrl(s3Key, 6 * 3600);
  const local = streamService.resolveLocalPath(s3Key);
  if (!local) throw new Error('The file is not in storage');
  return local;
}

/** Runs the tasks two at a time; a failed one is logged, skipped and counted. */
async function inTurns<T>(tasks: Array<() => Promise<T>>, what: string): Promise<{ out: T[]; failed: number }> {
  const out: T[] = [];
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const task = tasks[next++];
      try {
        out.push(await task());
      } catch (error) {
        failed++;
        logger.warn('Clip signals: a file could not be read', { what, error: (error as Error).message.slice(0, 300) });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, tasks.length) }, worker));
  return { out, failed };
}

/** Reads the picked files and finds their moments; `failed` counts files that could not be read. */
export async function measureAv(
  pick: AvPick, signal: AbortSignal, inputOf: (s3Key: string) => Promise<string> = inputFor,
): Promise<{ events: AvEvent[]; failed: number }> {
  const sounds = await inTurns(pick.audio.map((a) => async () => analyseAudio(await inputOf(a.track.s3Key), signal, a.person)), 'sound');
  const pictures = await inTurns(pick.video.map((v) => async () => {
    const motion = await analyseVideo(await inputOf(v.track.s3Key), signal);
    return motion ? detectMotion(motion, v.kind) : [];
  }), 'picture');
  const audio = detectAudioEvents(sounds.out.filter((s): s is TrackAudio => s !== null));
  return { events: mergeEvents([...audio, ...pictures.out.flat()]), failed: sounds.failed + pictures.failed };
}

function budgetMs(durationSec: number): number {
  return Math.min(MAX_BUDGET_MS, Math.max(MIN_BUDGET_MS, durationSec * 1000 * 0.75));
}

/** The take's media moments, from the kept result when it still matches its files. */
async function mediaEvents(recordingId: string, durationSec: number): Promise<AvEvent[]> {
  const tracks = await Track.find({ recordingId, status: 'ready' }).sort({ createdAt: 1 })
    .select('participantId type sourceType s3Key hasAudio').lean<AvTrackRow[]>();
  const pick = pickAvTracks(tracks.filter((t) => t.s3Key));
  if (!pick.audio.length && !pick.video.length) return [];
  const source = avSourceKey(pick);
  const kept = await TakeAvSignals.findOne({ recordingId }).select('source events').lean<{ source: string; events: AvEvent[] }>();
  if (kept?.source === source) return kept.events;

  const started = Date.now();
  // Its own budget, and the clip-detection run's time limit (services/jobAttempt.ts) when it runs inside one.
  const run = attemptSignal();
  const signal = run ? AbortSignal.any([AbortSignal.timeout(budgetMs(durationSec)), run]) : AbortSignal.timeout(budgetMs(durationSec));
  const { events, failed } = await measureAv(pick, signal);
  if (signal.aborted) throw new Error('Sound and picture analysis ran out of time');
  const ms = Date.now() - started;
  // A file that could not be read this time (storage hiccup) is tried again next run: nothing is kept.
  if (failed) return events;
  await TakeAvSignals.updateOne({ recordingId }, {
    $set: { source, events, audioTracks: pick.audio.length, videoTracks: pick.video.length, durationSec, ms },
  }, { upsert: true });
  logger.info('Clip signals measured', { recordingId, events: events.length, ms, durationSec, audio: pick.audio.length, video: pick.video.length });
  return events;
}

/** Every sound, picture and timing moment of the take; transcript timing only when the media cannot be read. */
export async function takeAvEvents(recordingId: string, words: TimedWord[], durationSec: number): Promise<AvEvent[]> {
  const fromTalk = [...detectFastTalk(words), ...detectQuickTurns(words)];
  try {
    return mergeEvents([...(await mediaEvents(recordingId, durationSec)), ...fromTalk]);
  } catch (error) {
    logger.warn('Clip signals: scoring from the transcript alone', { recordingId, error: (error as Error).message.slice(0, 300) });
    return mergeEvents(fromTalk);
  }
}

/**
 * The take's moments without measuring anything new: the sound and picture
 * moments already kept for it (any detection run measured them) plus the
 * timing ones from the words. For requests that answer at once (directed clips).
 */
export async function keptAvEvents(recordingId: string, words: TimedWord[]): Promise<AvEvent[]> {
  const kept = await TakeAvSignals.findOne({ recordingId }).select('events').lean<{ events?: AvEvent[] }>();
  return mergeEvents([...(kept?.events ?? []), ...detectFastTalk(words), ...detectQuickTurns(words)]);
}
