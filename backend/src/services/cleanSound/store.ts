import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { CleanSound, type ICleanSound } from '../../models/CleanSound';
import { Track } from '../../models/Track';
import { logger } from '../../utils/logger';
import { probeMedia } from '../export/ffmpegRun';
import { inputLink, uploadFile } from '../export/storage';
import { cleanKeys, engineOf, isCurrent, type CleanStrength } from './chain';
import { makeCleanCopy } from './make';

/**
 * The cleaned copies as rows (models/CleanSound.ts): who asks for one, the
 * worker that makes it (queues/cleanSoundQueue.ts runs `makeStored`), and
 * what the editor is told. A row that is preparing but whose heartbeat has
 * stopped (a restart) is taken over by the next request.
 */

export interface CleanTrack { _id: mongoose.Types.ObjectId; recordingId: mongoose.Types.ObjectId; s3Key?: string; duration?: number }
export type CleanState = 'none' | 'queued' | 'preparing' | 'ready' | 'error';
export interface CleanView { trackId: string; status: CleanState; progress: number }

const BEAT_MS = 10_000;
const STALE_MS = 60_000;
/** A failed copy is tried again on request after this long. */
const RETRY_MS = 5 * 60_000;
const SAVE_EVERY_MS = 2000;

type Row = Pick<ICleanSound, 'trackId' | 'status' | 'engine' | 'sourceKey' | 'key' | 'progress' | 'beatAt' | 'updatedAt'>;

export async function tracksById(ids: string[]): Promise<CleanTrack[]> {
  const valid = ids.filter((id) => mongoose.Types.ObjectId.isValid(id));
  return Track.find({ _id: { $in: valid } }).select('recordingId s3Key duration').lean<CleanTrack[]>();
}

function stateOf(row: Row | undefined, track: CleanTrack, strength: CleanStrength): CleanState {
  if (!row || !track.s3Key || row.engine !== engineOf(strength) || row.sourceKey !== track.s3Key) return 'none';
  if (row.status === 'ready') return isCurrent(row, track.s3Key) ? 'ready' : 'none';
  if (row.status === 'preparing' && Date.now() - new Date(row.beatAt).getTime() > STALE_MS) return 'none';
  return row.status;
}

/** Where each track's copy stands. */
export async function cleanStatus(tracks: CleanTrack[], strength: CleanStrength): Promise<CleanView[]> {
  const rows = await CleanSound.find({ trackId: { $in: tracks.map((t) => t._id) }, strength }).select('trackId status engine sourceKey key progress beatAt updatedAt').lean<Row[]>();
  const byTrack = new Map(rows.map((r) => [String(r.trackId), r]));
  return tracks.map((t) => {
    const row = byTrack.get(String(t._id));
    const status = stateOf(row, t, strength);
    return { trackId: String(t._id), status, progress: status === 'ready' ? 1 : status === 'preparing' ? row?.progress ?? 0 : 0 };
  });
}

/**
 * Asks for the copies that are missing (or out of date, or failed a while
 * ago). `enqueue` puts one job on the queue; the row is marked queued first,
 * so asking twice does not make two.
 */
export async function requestClean(tracks: CleanTrack[], strength: CleanStrength, enqueue: (trackId: string) => Promise<unknown>): Promise<CleanView[]> {
  const views = await cleanStatus(tracks, strength);
  for (const [i, v] of views.entries()) {
    const t = tracks[i];
    if (!t.s3Key || v.status === 'ready' || v.status === 'queued' || v.status === 'preparing') continue;
    if (v.status === 'error') {
      const row = await CleanSound.findOne({ trackId: t._id, strength }).select('updatedAt').lean<{ updatedAt: Date }>();
      if (row && Date.now() - new Date(row.updatedAt).getTime() < RETRY_MS) continue;
    }
    await CleanSound.updateOne(
      { trackId: t._id, strength },
      { $set: { recordingId: t.recordingId, engine: engineOf(strength), sourceKey: t.s3Key, status: 'queued', progress: 0, beatAt: new Date() }, $unset: { error: 1 } },
      { upsert: true },
    );
    await enqueue(String(t._id));
    views[i] = { ...v, status: 'queued', progress: 0 };
  }
  return views;
}

/** Takes the row for this worker: only a queued row, or one whose maker has died. */
async function claim(trackId: string, strength: CleanStrength): Promise<boolean> {
  const stale = new Date(Date.now() - STALE_MS);
  const row = await CleanSound.findOneAndUpdate(
    { trackId, strength, $or: [{ status: 'queued' }, { status: 'preparing', beatAt: { $lt: stale } }] },
    { $set: { status: 'preparing', progress: 0, beatAt: new Date() } },
    { new: true },
  ).lean();
  return Boolean(row);
}

/** Makes and stores one copy (the queue's job). Returns false when another worker has it or nothing is wanted. */
export async function makeStored(trackId: string, strength: CleanStrength): Promise<boolean> {
  const [track] = await tracksById([trackId]);
  if (!track?.s3Key || !(await claim(trackId, strength))) return false;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-clean-'));
  const control = new AbortController();
  let progress = 0;
  let saved = 0;
  const beat = setInterval(() => {
    const now = Date.now();
    void CleanSound.updateOne({ trackId, strength, status: 'preparing' }, { $set: { beatAt: new Date(), ...(now - saved >= SAVE_EVERY_MS ? { progress: Math.round(progress * 100) / 100 } : {}) } })
      .then((r) => { saved = now; if (r.matchedCount === 0) control.abort(); }).catch(() => undefined);
  }, Math.min(BEAT_MS, SAVE_EVERY_MS));
  try {
    const input = await inputLink(track.s3Key);
    const probe = await probeMedia(input);
    if (!probe.audio) throw new Error('no sound stream');
    const made = await makeCleanCopy({
      input, leadSec: probe.audio.leadSec, durationSec: probe.durationSec || track.duration || 0, strength, outDir: dir, preview: true, signal: control.signal,
      onProgress: (f) => { progress = f * 0.95; },
    });
    const keys = cleanKeys(trackId, strength);
    await uploadFile(keys.key, made.flac, 'audio/flac', { signal: control.signal });
    await uploadFile(keys.previewKey, made.m4a as string, 'audio/mp4', { signal: control.signal });
    await CleanSound.updateOne({ trackId, strength, sourceKey: track.s3Key }, {
      $set: { status: 'ready', progress: 1, ...keys, durationSec: probe.durationSec, measured: { lufs: made.lufs, truePeak: made.truePeak, gainDb: made.gainDb }, beatAt: new Date() },
    });
    logger.info('Clean sound ready', { trackId, strength, lufs: made.lufs, gainDb: made.gainDb });
    return true;
  } catch (error) {
    if (!control.signal.aborted) await CleanSound.updateOne({ trackId, strength }, { $set: { status: 'error', error: (error as Error).message.slice(0, 500) } }).catch(() => undefined);
    throw error;
  } finally {
    clearInterval(beat);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The stored copy of this file, when there is a current one. */
export async function storedCopy(trackId: string, sourceKey: string, strength: CleanStrength): Promise<{ key: string; previewKey?: string } | null> {
  const row = await CleanSound.findOne({ trackId, strength }).select('status engine sourceKey key previewKey').lean<Pick<ICleanSound, 'status' | 'engine' | 'sourceKey' | 'key' | 'previewKey'>>();
  return row && isCurrent(row, sourceKey) ? { key: row.key as string, ...(row.previewKey ? { previewKey: row.previewKey } : {}) } : null;
}
