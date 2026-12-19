import { spawn } from 'child_process';
import { deflateSync, inflateSync } from 'zlib';
import mongoose from 'mongoose';
import { TrackShots, type ITrackShots } from '../models/TrackShots';
import { getPresignedDownloadUrl } from './r2Service';
import { streamService } from './streamService';
import { ACTIVITY_PER_SEC, analyse, analyseFps, FrameScorer, shotDecodeArgs, type ShotAnalysis } from '../utils/shotDetect';
import { logger } from '../utils/logger';
import { ffArgs } from '../utils/ffmpegInput';

/**
 * Shots and picture activity of a video track (utils/shotDetect.ts), read
 * once and kept (models/TrackShots.ts). Same shape as services/trackPeaks.ts:
 * ffmpeg decodes the picture to 64x36 grey frames and only two numbers a
 * frame are held, so a two-hour file uses a few megabytes. Started in the
 * background when an added file is prepared (services/media/prepare.ts),
 * and on first request for any other video track; the row is the lock, taken
 * over when its heartbeat stops. Costs about one decode of the file: the
 * small output is cheap, the decoding of the original is what takes time.
 */

export type ShotsResult =
  | { status: 'ready'; fps: number; cuts: number[]; per: number; activity: Uint8Array }
  | { status: 'preparing' }
  | { status: 'none' }
  | { status: 'error' };

export interface ShotsTrack { _id: mongoose.Types.ObjectId; recordingId: mongoose.Types.ObjectId; s3Key: string; fps?: number }
type Row = Pick<ITrackShots, 's3Key' | 'status' | 'fps' | 'cuts' | 'per' | 'activity' | 'beatAt'>;

const BEAT_MS = 10_000;
const STALE_MS = 45_000;
const RETRY_MS = 5 * 60_000;
const DECODE_TIMEOUT_MS = 2 * 60 * 60 * 1000;
const MAX_PARALLEL = 1;
const NO_PICTURE = /matches no streams|does not contain any stream|Stream map '0:v:0' matches/i;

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

function decode(input: string, fps: number): Promise<ShotAnalysis> {
  return new Promise((resolve, reject) => {
    const scorer = new FrameScorer(fps);
    const ff = spawn('ffmpeg', ffArgs('ffmpeg', shotDecodeArgs(input, fps)), { stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    const timer = setTimeout(() => ff.kill('SIGKILL'), DECODE_TIMEOUT_MS);
    ff.stdout?.on('data', (chunk: Buffer) => scorer.push(chunk));
    ff.stderr?.on('data', (chunk: Buffer) => { if (said.length < 4000) said += chunk.toString(); });
    ff.on('error', (error) => { clearTimeout(timer); reject(error); });
    ff.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(analyse(scorer, fps));
      else reject(new Error(said.trim() || `ffmpeg stopped (${code})`));
    });
  });
}

/** Reads the track's picture from storage (or the local uploads folder for old tracks). 'none' when the file has no picture. */
async function readShots(track: ShotsTrack): Promise<ShotAnalysis | 'none'> {
  const fps = analyseFps(track.fps);
  try {
    if (!(await streamService.getR2FileInfo(track.s3Key)).exists) {
      const local = streamService.resolveLocalPath(track.s3Key);
      if (!local) throw new Error('The file is not in storage');
      return await decode(local, fps);
    }
    return await decode(await getPresignedDownloadUrl(track.s3Key, 3 * 3600), fps);
  } catch (error) {
    if (NO_PICTURE.test((error as Error).message)) return 'none';
    throw error;
  }
}

async function compute(track: ShotsTrack): Promise<void> {
  const trackId = track._id;
  const beat = setInterval(() => {
    TrackShots.updateOne({ trackId, status: 'preparing' }, { $set: { beatAt: new Date() } }).catch(() => undefined);
  }, BEAT_MS);
  const started = Date.now();
  try {
    await slot();
    try {
      const made = await readShots(track);
      const set = made === 'none'
        ? { status: 'none', frames: 0, cuts: [] }
        : { status: 'ready', fps: made.fps, frames: made.frames, cuts: made.cuts, per: ACTIVITY_PER_SEC, activity: deflateSync(Buffer.from(made.activity)) };
      await TrackShots.updateOne({ trackId }, { $set: { ...set, beatAt: new Date() }, $unset: { error: 1, ...(made === 'none' ? { activity: 1 } : {}) } });
      logger.info('Track shots ready', { trackId: String(trackId), ms: Date.now() - started, cuts: made === 'none' ? 0 : made.cuts.length });
    } finally {
      release();
    }
  } catch (error) {
    logger.error(`Track shots failed for ${String(trackId)}`, error as Error);
    await TrackShots.updateOne({ trackId }, { $set: { status: 'error', beatAt: new Date(), error: (error as Error).message.slice(0, 500) }, $unset: { activity: 1 } }).catch(() => undefined);
  } finally {
    clearInterval(beat);
    jobs.delete(String(trackId));
  }
}

/** Take the row for computing: none yet, its file changed, its worker died, or its failure is old. One query, so one caller wins. */
async function claim(track: ShotsTrack): Promise<boolean> {
  const now = Date.now();
  try {
    await TrackShots.findOneAndUpdate(
      {
        trackId: track._id,
        $or: [
          { s3Key: { $ne: track.s3Key } },
          { status: 'preparing', beatAt: { $lt: new Date(now - STALE_MS) } },
          { status: 'error', beatAt: { $lt: new Date(now - RETRY_MS) } },
        ],
      },
      { $set: { status: 'preparing', beatAt: new Date(now), s3Key: track.s3Key, recordingId: track.recordingId }, $unset: { activity: 1, error: 1 } },
      { upsert: true },
    );
    return true;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return false;
    throw error;
  }
}

function answer(row: Row | null, track: ShotsTrack): ShotsResult | null {
  if (!row || row.s3Key !== track.s3Key) return null;
  if (row.status === 'ready' && row.activity) {
    const stored = row.activity as Buffer | { buffer: Buffer };
    const bytes = inflateSync(Buffer.isBuffer(stored) ? stored : Buffer.from(stored.buffer));
    return { status: 'ready', fps: row.fps, cuts: row.cuts ?? [], per: row.per, activity: new Uint8Array(bytes) };
  }
  if (row.status === 'none') return { status: 'none' };
  if (row.status === 'error' && Date.now() - row.beatAt.getTime() < RETRY_MS) return { status: 'error' };
  if (row.status === 'preparing' && Date.now() - row.beatAt.getTime() < STALE_MS) return { status: 'preparing' };
  return null;
}

const read = (track: ShotsTrack) => TrackShots.findOne({ trackId: track._id }).select('s3Key status fps cuts per activity beatAt').lean<Row>();

/** The track's shots and activity, or where reading them stands (started here when nobody is on it). Never waits for the decode. */
export async function shotsFor(track: ShotsTrack): Promise<ShotsResult> {
  const known = answer(await read(track), track);
  if (known) return known;
  if (!jobs.has(String(track._id)) && await claim(track)) {
    const job = compute(track);
    jobs.set(String(track._id), job);
  }
  return { status: 'preparing' };
}

/** Reads the track now and waits until it is done (the media prepare job, which runs in the background anyway). */
export async function analyseTrack(track: ShotsTrack): Promise<void> {
  const known = answer(await read(track), track);
  if (known && known.status !== 'preparing') return;
  const mine = jobs.get(String(track._id));
  if (mine) { await mine; return; }
  if (!(await claim(track))) return;
  const job = compute(track);
  jobs.set(String(track._id), job);
  await job;
}
