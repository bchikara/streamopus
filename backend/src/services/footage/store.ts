import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { FootageJob, type FootageKind, type IFootageJob, type StoredSample } from '../../models/FootageJob';
import { Track } from '../../models/Track';
import { logger } from '../../utils/logger';
import { attemptSignal } from '../jobAttempt';
import { probeMedia } from '../media/probe';
import { inputLink, uploadFile } from '../export/storage';
import { STEADY_ENGINE, makeSteadyCopy } from './steady';
import { SAMPLE_FPS, SUBJECT_ENGINE, findSubject } from './subject';

/**
 * The footage jobs as rows (models/FootageJob.ts): who asks for one, the worker that makes it
 * (queues/footageQueue.ts runs `makeStored`), and what the editor is told. The same rules as sound
 * clean-up (services/cleanSound/store.ts): a row that is preparing but whose heartbeat has stopped
 * (a restart) is taken over by the next request; a failed one is tried again after a pause.
 */

export interface FootageTrack { _id: mongoose.Types.ObjectId; recordingId: mongoose.Types.ObjectId; s3Key?: string; duration?: number }
export type FootageState = 'none' | 'queued' | 'preparing' | 'ready' | 'error';
export interface FootageView { trackId: string; status: FootageState; progress: number; error?: string }

const BEAT_MS = 2000;
const STALE_MS = 60_000;
const RETRY_MS = 5 * 60_000;

type Row = Pick<IFootageJob, 'trackId' | 'status' | 'engine' | 'sourceKey' | 'key' | 'progress' | 'beatAt' | 'updatedAt' | 'error'>;

export const engineOf = (kind: FootageKind): string => (kind === 'subject' ? SUBJECT_ENGINE : STEADY_ENGINE);
export const isFootageKind = (v: unknown): v is FootageKind => v === 'steady-light' || v === 'steady-strong' || v === 'subject';
export const steadyKey = (trackId: string, kind: FootageKind): string => `uploads/steady/${trackId}/${kind}-${STEADY_ENGINE}.mp4`;

/** The row is a finished result of this file made by this engine. */
export function isCurrent(row: Pick<Row, 'status' | 'engine' | 'sourceKey' | 'key'> & { kind?: FootageKind } | null | undefined, kind: FootageKind, sourceKey: string): boolean {
  return Boolean(row && row.status === 'ready' && row.engine === engineOf(kind) && row.sourceKey === sourceKey && (kind === 'subject' || row.key));
}

export async function tracksById(ids: string[]): Promise<FootageTrack[]> {
  const valid = ids.filter((id) => mongoose.Types.ObjectId.isValid(id));
  return Track.find({ _id: { $in: valid } }).select('recordingId s3Key duration').lean<FootageTrack[]>();
}

function stateOf(row: Row | undefined, track: FootageTrack, kind: FootageKind): FootageState {
  if (!row || !track.s3Key || row.engine !== engineOf(kind) || row.sourceKey !== track.s3Key) return 'none';
  if (row.status === 'ready') return isCurrent(row, kind, track.s3Key) ? 'ready' : 'none';
  if (row.status === 'preparing' && Date.now() - new Date(row.beatAt).getTime() > STALE_MS) return 'none';
  return row.status;
}

/** Where each track's job stands. */
export async function footageStatus(tracks: FootageTrack[], kind: FootageKind): Promise<FootageView[]> {
  const rows = await FootageJob.find({ trackId: { $in: tracks.map((t) => t._id) }, kind }).select('trackId status engine sourceKey key progress beatAt updatedAt error').lean<Row[]>();
  const byTrack = new Map(rows.map((r) => [String(r.trackId), r]));
  return tracks.map((t) => {
    const row = byTrack.get(String(t._id));
    const status = stateOf(row, t, kind);
    const progress = status === 'ready' ? 1 : status === 'preparing' ? row?.progress ?? 0 : 0;
    return { trackId: String(t._id), status, progress, ...(status === 'error' && row?.error ? { error: row.error } : {}) };
  });
}

/** Asks for the jobs that are missing, out of date, or failed a while ago. The row is marked queued first, so asking twice makes one. */
export async function requestFootage(tracks: FootageTrack[], kind: FootageKind, enqueue: (trackId: string) => Promise<unknown>): Promise<FootageView[]> {
  const views = await footageStatus(tracks, kind);
  for (const [i, v] of views.entries()) {
    const t = tracks[i];
    if (!t.s3Key || v.status === 'ready' || v.status === 'queued' || v.status === 'preparing') continue;
    if (v.status === 'error') {
      const row = await FootageJob.findOne({ trackId: t._id, kind }).select('updatedAt').lean<{ updatedAt: Date }>();
      if (row && Date.now() - new Date(row.updatedAt).getTime() < RETRY_MS) continue;
    }
    await FootageJob.updateOne(
      { trackId: t._id, kind },
      { $set: { recordingId: t.recordingId, engine: engineOf(kind), sourceKey: t.s3Key, status: 'queued', progress: 0, beatAt: new Date() }, $unset: { error: 1 } },
      { upsert: true },
    );
    await enqueue(String(t._id));
    views[i] = { trackId: v.trackId, status: 'queued', progress: 0 };
  }
  return views;
}

/** Takes the row for this worker: only a queued row, or one whose maker has died. */
async function claim(trackId: string, kind: FootageKind): Promise<boolean> {
  const stale = new Date(Date.now() - STALE_MS);
  const row = await FootageJob.findOneAndUpdate(
    { trackId, kind, $or: [{ status: 'queued' }, { status: 'preparing', beatAt: { $lt: stale } }] },
    { $set: { status: 'preparing', progress: 0, beatAt: new Date() } },
    { new: true },
  ).lean();
  return Boolean(row);
}

/** Makes the result itself: the steadied copy stored, or the samples. */
async function produce(track: FootageTrack, kind: FootageKind, dir: string, signal: AbortSignal, onProgress: (f: number) => void): Promise<Partial<IFootageJob>> {
  const input = await inputLink(track.s3Key as string);
  const probed = await probeMedia(input);
  if (!probed.ok || !probed.probe.hasVideo) throw new Error('no picture to work on');
  const p = probed.probe;
  const durationSec = p.duration || track.duration || 0;
  if (kind === 'subject') {
    const samples = await findSubject({ input, width: p.width ?? 0, height: p.height ?? 0, durationSec, signal, onProgress });
    return { samples, sampleFps: SAMPLE_FPS, durationSec };
  }
  const strength = kind === 'steady-strong' ? 'strong' : 'light';
  const file = await makeSteadyCopy({ input, strength, fps: p.fps ?? 30, durationSec, outDir: dir, signal, onProgress: (f) => onProgress(f * 0.95) });
  const key = steadyKey(String(track._id), kind);
  await uploadFile(key, file, 'video/mp4', { signal });
  return { key, durationSec };
}

/** Makes and stores one result (the queue's job). Returns false when another worker has it or nothing is wanted. */
export async function makeStored(trackId: string, kind: FootageKind): Promise<boolean> {
  const [track] = await tracksById([trackId]);
  if (!track?.s3Key || !(await claim(trackId, kind))) return false;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-footage-'));
  const control = new AbortController();
  // A queue run that passes its time limit (services/jobAttempt.ts) stops this work too.
  const run = attemptSignal();
  if (run?.aborted) control.abort();
  run?.addEventListener('abort', () => control.abort(), { once: true });
  let progress = 0;
  const beat = setInterval(() => {
    void FootageJob.updateOne({ trackId, kind, status: 'preparing' }, { $set: { beatAt: new Date(), progress: Math.round(progress * 100) / 100 } })
      .then((r) => { if (r.matchedCount === 0) control.abort(); }).catch(() => undefined);
  }, BEAT_MS);
  try {
    const made = await produce(track, kind, dir, control.signal, (f) => { progress = f; });
    // Stopped meanwhile (timed out, or the row was taken over): the result is not this run's to write.
    if (control.signal.aborted) return false;
    await FootageJob.updateOne({ trackId, kind, sourceKey: track.s3Key }, { $set: { ...made, status: 'ready', progress: 1, beatAt: new Date() } });
    logger.info('Footage job ready', { trackId, kind });
    return true;
  } catch (error) {
    if (!control.signal.aborted) await FootageJob.updateOne({ trackId, kind }, { $set: { status: 'error', error: (error as Error).message.slice(0, 300) } }).catch(() => undefined);
    throw error;
  } finally {
    clearInterval(beat);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** A run that passed its time limit: its row, if still preparing, is failed so the editor asks again after the pause. */
export async function markTimedOut(trackId: string, kind: FootageKind): Promise<void> {
  await FootageJob.updateOne({ trackId, kind, status: 'preparing' }, { $set: { status: 'error', error: 'took too long' } }).catch(() => undefined);
}

/** The stored steadied copy of this file, when there is a current one. */
export async function storedSteady(trackId: string, sourceKey: string, kind: FootageKind): Promise<string | null> {
  const row = await FootageJob.findOne({ trackId, kind }).select('status engine sourceKey key').lean<Row>();
  return row && isCurrent(row, kind, sourceKey) ? (row.key as string) : null;
}

/** The subject samples of this track, when they are made and current. */
export async function storedSubject(track: FootageTrack): Promise<{ fps: number; samples: StoredSample[] } | null> {
  const row = await FootageJob.findOne({ trackId: track._id, kind: 'subject' }).select('status engine sourceKey samples sampleFps').lean<Row & Pick<IFootageJob, 'samples' | 'sampleFps'>>();
  return row && track.s3Key && isCurrent(row, 'subject', track.s3Key) ? { fps: row.sampleFps ?? SAMPLE_FPS, samples: row.samples ?? [] } : null;
}
