import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { AudioEnhance, type IAudioEnhance } from '../../models/AudioEnhance';
import { Recording } from '../../models/Project';
import { Track } from '../../models/Track';
import { logger } from '../../utils/logger';
import { aiRegistry, configured } from '../aiProviders';
import { storedCopy } from '../cleanSound/store';
import { buildEditSource, type OwnedRecording } from '../editSource';
import { probeMedia } from '../export/ffmpegRun';
import { inputLink, uploadFile } from '../export/storage';
import { deleteObject } from '../r2Service';
import { TARGETS, VOICE_STRENGTH, enhanceKeys, sourceSignature, speakerSpread, type EnhanceTarget, type VoiceSource } from './plan';
import { renderEnhance, type VoiceIn } from './render';
import { comingSoon } from '../../utils/comingSoon';

/**
 * Enhanced renditions as rows (models/AudioEnhance.ts): what the session page
 * is told, who asks for one, and the worker that makes it
 * (queues/audioEnhanceQueue.ts runs `makeEnhanced`). Same lock and heartbeat
 * rules as the editor's sound copies (services/cleanSound/store.ts): a row
 * that is preparing but whose heartbeat stopped is taken over by the next ask.
 */

export type EnhanceState = 'none' | 'queued' | 'preparing' | 'ready' | 'error';
export interface EnhanceView {
  target: EnhanceTarget;
  lufs: number;
  status: EnhanceState;
  progress: number;
  /** The files changed since it was made (a voice re-uploaded, a new engine): asking again makes it anew. */
  stale?: boolean;
  measured?: IAudioEnhance['measured'] & { spreadBefore: number; spreadAfter: number | null };
  sizeBytes?: number;
  provider?: string;
}
export interface EnhanceSummary { canEnhance: boolean; voices: number; renditions: EnhanceView[] }

const BEAT_MS = 2000;
const STALE_MS = 60_000;

interface Voice extends VoiceSource { name: string }
type Row = Pick<IAudioEnhance, 'target' | 'status' | 'signature' | 'progress' | 'beatAt' | 'measured' | 'sizeBytes' | 'provider' | 'masterKey' | 'afterKey' | 'beforeKey'>;

/** One voice per person: their own sound file, else their camera's sound (services/editSource.ts picks the same). */
export async function voicesOf(recording: OwnedRecording): Promise<Voice[]> {
  const source = await buildEditSource(recording);
  const picks = source.people.map((p) => ({ name: p.name, ref: p.audio ?? (p.video?.hasAudio ? p.video : undefined) })).filter((p) => p.ref);
  const ids = picks.map((p) => p.ref?.trackId as string);
  const tracks = await Track.find({ _id: { $in: ids } }).select('s3Key').lean<Array<{ _id: mongoose.Types.ObjectId; s3Key?: string }>>();
  const keyOf = new Map(tracks.map((t) => [String(t._id), t.s3Key]));
  return picks.flatMap((p) => {
    const trackId = p.ref?.trackId as string;
    const s3Key = keyOf.get(trackId);
    return s3Key ? [{ trackId, s3Key, name: p.name }] : [];
  });
}

const providerId = (): string => aiRegistry().choices.enhance.id ?? 'none';

function stateOf(row: Row | undefined): EnhanceState {
  if (!row) return 'none';
  if (row.status === 'preparing' && Date.now() - new Date(row.beatAt).getTime() > STALE_MS) return 'none';
  return row.status;
}

function viewOf(target: EnhanceTarget, row: Row | undefined, signature: string): EnhanceView {
  const status = stateOf(row);
  const base: EnhanceView = { target, lufs: TARGETS[target].lufs, status, progress: status === 'ready' ? 1 : status === 'preparing' ? row?.progress ?? 0 : 0 };
  if (!row || status !== 'ready') return base;
  const m = row.measured;
  return {
    ...base, provider: row.provider, ...(row.signature !== signature ? { stale: true } : {}), ...(row.sizeBytes ? { sizeBytes: row.sizeBytes } : {}),
    ...(m ? { measured: { ...m, spreadBefore: speakerSpread(m.before.speakers), spreadAfter: m.after.speakers.length ? speakerSpread(m.after.speakers) : null } } : {}),
  };
}

async function rowsOf(recordingId: string): Promise<Map<string, Row>> {
  const rows = await AudioEnhance.find({ recordingId }).select('target status signature progress beatAt measured sizeBytes provider masterKey afterKey beforeKey').lean<Row[]>();
  return new Map(rows.map((r) => [r.target, r]));
}

export async function enhanceSummary(recording: OwnedRecording): Promise<EnhanceSummary> {
  const voices = await voicesOf(recording);
  const signature = sourceSignature(voices, providerId());
  const rows = await rowsOf(String(recording._id));
  return { canEnhance: configured('enhance'), voices: voices.length, renditions: (['podcast', 'video'] as const).map((t) => viewOf(t, rows.get(t), signature)) };
}

/**
 * Asks for a rendition. Nothing happens when a current one is ready or on its
 * way; otherwise the row is marked queued (so asking twice makes one) and one
 * job goes on the queue. A failed one is tried again at once: the person asked.
 */
export async function requestEnhance(recording: OwnedRecording, userId: string, target: EnhanceTarget, enqueue: () => Promise<unknown>): Promise<EnhanceSummary> {
  const voices = await voicesOf(recording);
  const signature = sourceSignature(voices, providerId());
  const row = (await rowsOf(String(recording._id))).get(target);
  const state = stateOf(row);
  const current = row?.signature === signature && (state === 'ready' || state === 'queued' || state === 'preparing');
  if (voices.length > 0 && !current) {
    await AudioEnhance.updateOne(
      { recordingId: recording._id, target },
      { $set: { userId, provider: providerId(), signature, status: 'queued', progress: 0, beatAt: new Date() }, $unset: { error: 1 } },
      { upsert: true },
    );
    await enqueue();
  }
  return enhanceSummary(recording);
}

async function claim(recordingId: string, target: EnhanceTarget): Promise<IAudioEnhance | null> {
  const stale = new Date(Date.now() - STALE_MS);
  return AudioEnhance.findOneAndUpdate(
    { recordingId, target, $or: [{ status: 'queued' }, { status: 'preparing', beatAt: { $lt: stale } }] },
    { $set: { status: 'preparing', progress: 0, beatAt: new Date() } },
    { new: true },
  ).lean<IAudioEnhance>();
}

/** Signed links to each voice, with where its sound starts, and the editor's Studio sound copy when it has one. */
async function prepareVoices(voices: Voice[]): Promise<{ list: VoiceIn[]; durationSec: number }> {
  const list: VoiceIn[] = [];
  for (const v of voices) {
    const input = await inputLink(v.s3Key);
    const probe = await probeMedia(input);
    if (!probe.audio) continue;
    const copy = await storedCopy(v.trackId, v.s3Key, VOICE_STRENGTH);
    list.push({ trackId: v.trackId, name: v.name, input, leadSec: probe.audio.leadSec, durationSec: probe.durationSec, ...(copy ? { cleaned: await inputLink(copy.key) } : {}) });
  }
  return { list, durationSec: list.reduce((m, v) => Math.max(m, v.durationSec), 0) };
}

/** Removes the files of an older rendition this one replaced. */
async function dropOld(row: IAudioEnhance, keep: string[]): Promise<void> {
  for (const key of [row.masterKey, row.afterKey, row.beforeKey]) {
    if (key && !keep.includes(key) && !(await deleteObject(key))) logger.warn('Old enhanced file not deleted', { key });
  }
}

interface Job { recordingId: string; target: EnhanceTarget; row: IAudioEnhance; dir: string; control: AbortController; setProgress: (f: number) => void }

async function produce(j: Job, recording: OwnedRecording): Promise<void> {
  const enhancer = aiRegistry().enhancer;
  if (!enhancer) throw new Error(comingSoon('Audio enhance'));
  const voices = await voicesOf(recording);
  if (sourceSignature(voices, enhancer.id) !== j.row.signature) throw new Error('the take changed while it was queued');
  const { list, durationSec } = await prepareVoices(voices);
  if (!list.length) throw new Error('no sound to enhance');
  const made = await renderEnhance({ voices: list, durationSec, target: j.target, outDir: j.dir, enhancer, signal: j.control.signal, workDir: j.dir, onProgress: (f) => j.setProgress(f * 0.92) });
  const keys = enhanceKeys(j.recordingId, j.target, j.row.signature);
  const sizeBytes = await uploadFile(keys.master, made.master, 'audio/flac', { signal: j.control.signal });
  await uploadFile(keys.after, made.after, 'audio/mp4', { signal: j.control.signal });
  await uploadFile(keys.before, made.before, 'audio/mp4', { signal: j.control.signal });
  const done = await AudioEnhance.updateOne({ recordingId: j.recordingId, target: j.target, signature: j.row.signature, status: 'preparing' }, {
    $set: { status: 'ready', progress: 1, masterKey: keys.master, afterKey: keys.after, beforeKey: keys.before, durationSec, sizeBytes, measured: made.measured, beatAt: new Date() },
  });
  if (done.matchedCount === 0) throw new Error('the rendition was asked for again while it was made');
  await dropOld(j.row, [keys.master, keys.after, keys.before]);
  logger.info('Audio enhanced', { recordingId: j.recordingId, target: j.target, provider: enhancer.id, lufs: made.measured.after.lufs, voices: list.length });
}

/** Makes and stores one rendition (the queue's job). False when another worker has it or nothing is wanted. */
export async function makeEnhanced(recordingId: string, target: EnhanceTarget): Promise<boolean> {
  const recording = await Recording.findById(recordingId)
    .select('projectId sessionId name duration audioOnly transcriptId participants prep.state prep.editable still').lean<OwnedRecording>();
  if (!recording) return false;
  const row = await claim(recordingId, target);
  if (!row) return false;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-enhance-'));
  const control = new AbortController();
  let progress = 0;
  const beat = setInterval(() => {
    void AudioEnhance.updateOne({ recordingId, target, status: 'preparing' }, { $set: { beatAt: new Date(), progress: Math.round(progress * 100) / 100 } })
      .then((r) => { if (r.matchedCount === 0) control.abort(); }).catch(() => undefined);
  }, BEAT_MS);
  try {
    await produce({ recordingId, target, row, dir, control, setProgress: (f) => { progress = f; } }, recording);
    return true;
  } catch (error) {
    if (!control.signal.aborted) await AudioEnhance.updateOne({ recordingId, target, status: 'preparing' }, { $set: { status: 'error', error: (error as Error).message.slice(0, 500) } }).catch(() => undefined);
    throw error;
  } finally {
    clearInterval(beat);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The stored key of one file of a ready rendition, for playback or download. */
export async function enhancedKey(recordingId: string, target: EnhanceTarget, file: 'master' | 'after' | 'before'): Promise<string | null> {
  const row = await AudioEnhance.findOne({ recordingId, target, status: 'ready' }).select('masterKey afterKey beforeKey').lean<Pick<IAudioEnhance, 'masterKey' | 'afterKey' | 'beforeKey'>>();
  if (!row) return null;
  return (file === 'master' ? row.masterKey : file === 'after' ? row.afterKey : row.beforeKey) ?? null;
}
