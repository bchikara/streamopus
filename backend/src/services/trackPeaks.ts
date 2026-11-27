import { spawn } from 'child_process';
import type { Readable } from 'stream';
import { deflateSync, inflateSync } from 'zlib';
import mongoose from 'mongoose';
import { TrackPeaks, type ITrackPeaks } from '../models/TrackPeaks';
import { getPresignedDownloadUrl } from './r2Service';
import { cancelStream, streamService } from './streamService';
import { BASE_PER, PEAK_SAMPLE_RATE, PeakCollector, peaksAt, type CollectedPeaks, type Per } from '../utils/peaks';
import { logger } from '../utils/logger';
import { ffArgs } from '../utils/ffmpegInput';

/**
 * The detailed waveform of a track for the editor's timeline, computed once
 * and kept (models/TrackPeaks.ts). ffmpeg decodes the sound to a thin mono
 * stream and only the peaks are held, so a two-hour track uses under a
 * megabyte of memory. The first request waits a few seconds for the result;
 * a long track answers "preparing" and finishes in the background while the
 * editor asks again. The TrackPeaks row is the lock: one computation per
 * track across requests and servers, taken over when its heartbeat stops.
 */

export type PeaksResult =
  | { status: 'ready'; per: Per; duration: number; peaks: number[] }
  | { status: 'preparing' }
  | { status: 'none' }
  | { status: 'error' };

export interface PeaksTrack { _id: mongoose.Types.ObjectId; recordingId: mongoose.Types.ObjectId; s3Key: string; format?: string }
type Row = Pick<ITrackPeaks, 's3Key' | 'status' | 'duration' | 'data' | 'beatAt'>;

/** How long a request waits for a computation before answering "preparing". */
const WAIT_MS = 6000;
const BEAT_MS = 10_000;
/** A computation whose heartbeat is this old has died (a restart); the next request takes it over. */
const STALE_MS = 45_000;
/** A failed track is tried again after this long, not on every request. */
const RETRY_MS = 60_000;
const DECODE_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_PARALLEL = 2;
const NO_SOUND = /matches no streams|does not contain any stream|Output file #0 does not contain/i;
/** Containers that may keep their index at the end: ffmpeg has to seek, so it reads them by address. */
const NEEDS_SEEK = /mp4|m4a|mov|quicktime/i;

const jobs = new Map<string, Promise<void>>();
let running = 0;
const waiting: Array<() => void> = [];

async function slot(): Promise<void> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
}
function release(): void {
  running--;
  waiting.shift()?.();
}

/** ffmpeg decoding `input` (or the stream given on stdin) to peaks. Rejects with what ffmpeg said. */
function decode(input: string, source?: Readable): Promise<CollectedPeaks> {
  return new Promise((resolve, reject) => {
    const collector = new PeakCollector();
    const ff = spawn('ffmpeg', ffArgs('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', input, '-vn', '-map', '0:a:0', '-ac', '1', '-ar', String(PEAK_SAMPLE_RATE), '-f', 's16le', 'pipe:1']),
      { stdio: [source ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    let said = '';
    const timer = setTimeout(() => ff.kill('SIGKILL'), DECODE_TIMEOUT_MS);
    ff.stdout?.on('data', (chunk: Buffer) => collector.push(chunk));
    ff.stderr?.on('data', (chunk: Buffer) => { if (said.length < 4000) said += chunk.toString(); });
    if (source && ff.stdin) {
      ff.stdin.on('error', () => undefined); // ffmpeg stopped reading (it failed or finished early)
      source.on('error', () => ff.kill('SIGKILL'));
      source.pipe(ff.stdin);
    }
    ff.on('error', (error) => { clearTimeout(timer); if (source) cancelStream(source); reject(error); });
    ff.on('close', (code) => {
      clearTimeout(timer);
      if (source && !source.readableEnded) cancelStream(source);
      if (code === 0) resolve(collector.finish());
      else reject(new Error(said.trim() || `ffmpeg stopped (${code})`));
    });
  });
}

/** Reads the track's sound from storage (or the local uploads folder for old tracks). 'none' when the file has no sound. */
async function readPeaks(track: PeaksTrack): Promise<CollectedPeaks | 'none'> {
  try {
    if (!(await streamService.getR2FileInfo(track.s3Key)).exists) {
      const local = streamService.resolveLocalPath(track.s3Key);
      if (!local) throw new Error('The file is not in storage');
      return await decode(local);
    }
    const byAddress = async () => decode(await getPresignedDownloadUrl(track.s3Key, 3600));
    if (NEEDS_SEEK.test(`${track.format ?? ''} ${track.s3Key.split('.').pop() ?? ''}`)) return await byAddress();
    try {
      return await decode('pipe:0', await streamService.createR2ReadStream(track.s3Key));
    } catch (error) {
      if (NO_SOUND.test((error as Error).message)) throw error;
      return await byAddress();
    }
  } catch (error) {
    if (NO_SOUND.test((error as Error).message)) return 'none';
    throw error;
  }
}

async function compute(track: PeaksTrack): Promise<void> {
  const trackId = track._id;
  const beat = setInterval(() => {
    TrackPeaks.updateOne({ trackId, status: 'preparing' }, { $set: { beatAt: new Date() } }).catch(() => undefined);
  }, BEAT_MS);
  const started = Date.now();
  try {
    await slot();
    try {
      const made = await readPeaks(track);
      const set = made === 'none'
        ? { status: 'none', count: 0, duration: 0 }
        : { status: 'ready', per: BASE_PER, count: made.bytes.length, duration: made.duration, data: deflateSync(made.bytes) };
      await TrackPeaks.updateOne({ trackId }, { $set: { ...set, beatAt: new Date() }, $unset: { error: 1, ...(made === 'none' ? { data: 1 } : {}) } });
      logger.info('Track waveform ready', { trackId: String(trackId), ms: Date.now() - started, seconds: made === 'none' ? 0 : made.duration });
    } finally {
      release();
    }
  } catch (error) {
    logger.error(`Track waveform failed for ${String(trackId)}`, error as Error);
    await TrackPeaks.updateOne({ trackId }, { $set: { status: 'error', beatAt: new Date(), error: (error as Error).message.slice(0, 500) }, $unset: { data: 1 } }).catch(() => undefined);
  } finally {
    clearInterval(beat);
    jobs.delete(String(trackId));
  }
}

/**
 * Take the track's row for computing: when there is none, when its file
 * changed, when the last worker died or when a failure is old enough to try
 * again. One query, so only one caller wins.
 */
async function claim(track: PeaksTrack): Promise<boolean> {
  const now = Date.now();
  try {
    await TrackPeaks.findOneAndUpdate(
      {
        trackId: track._id,
        $or: [
          { s3Key: { $ne: track.s3Key } },
          { status: 'preparing', beatAt: { $lt: new Date(now - STALE_MS) } },
          { status: 'error', beatAt: { $lt: new Date(now - RETRY_MS) } },
        ],
      },
      { $set: { status: 'preparing', beatAt: new Date(now), s3Key: track.s3Key, recordingId: track.recordingId }, $unset: { data: 1, error: 1 } },
      { upsert: true },
    );
    return true;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return false; // the row exists and is someone else's
    throw error;
  }
}

function answer(row: Row | null, track: PeaksTrack, per: Per): PeaksResult | null {
  if (!row || row.s3Key !== track.s3Key) return null;
  if (row.status === 'ready' && row.data) {
    const stored = row.data as Buffer | { buffer: Buffer };
    const bytes = inflateSync(Buffer.isBuffer(stored) ? stored : Buffer.from(stored.buffer));
    return { status: 'ready', per, duration: row.duration, peaks: peaksAt(bytes, per) };
  }
  if (row.status === 'none') return { status: 'none' };
  if (row.status === 'error' && Date.now() - row.beatAt.getTime() < RETRY_MS) return { status: 'error' };
  return null;
}

const read = (track: PeaksTrack) => TrackPeaks.findOne({ trackId: track._id }).select('s3Key status duration data beatAt').lean<Row>();

/** The track's waveform at `per` peaks per second, or where the computation stands. */
export async function peaksFor(track: PeaksTrack, per: Per): Promise<PeaksResult> {
  const known = answer(await read(track), track, per);
  if (known) return known;

  const id = String(track._id);
  let job = jobs.get(id);
  if (!job && await claim(track)) {
    job = compute(track);
    jobs.set(id, job);
  }
  if (!job) return { status: 'preparing' }; // another server is on it
  let timer: NodeJS.Timeout | undefined;
  const finished = await Promise.race([
    job.then(() => true),
    new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), WAIT_MS); }),
  ]);
  clearTimeout(timer);
  if (!finished) return { status: 'preparing' };
  return answer(await read(track), track, per) ?? { status: 'error' };
}
