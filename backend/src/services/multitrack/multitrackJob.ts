import fs from 'fs';
import os from 'os';
import path from 'path';
import { Recording, type IRecording } from '../../models/Project';
import type { IMultitrack, IMultitrackFile } from '../../models/Multitrack';
import { logger } from '../../utils/logger';
import { deleteObject, deleteTempFile, downloadFromR2, putFileStreamed } from '../r2Service';
import { measuredDuration, probeMedia } from '../media/probe';
import { maybeAutoTranscribe } from '../autoTranscript';
import { notifyTakeReady, notifyUploadFailed } from '../notifyEvents';
import { decodeForSync, rawReader } from './syncAudio';
import { measurePair, type SoundReader } from './syncMath';
import { alignPlan, syncFiles, type AlignedFile, type SyncInput } from './syncPlan';
import { renderArgs, runFfmpeg } from './alignRender';
import { createTracks, existingTracks, shiftWords, updateTracks, type Built } from './multitrackTracks';
import { probeColour } from '../media/colourTags';

/**
 * The sync job of a multitrack import (queue: queues/multitrackSyncQueue.ts).
 *
 * 'sync' (once every file is in): read each file, decode its sound, place
 * every file on one timeline (syncMath / syncPlan), write each at its place
 * on the take (alignRender), make the tracks, then the take is editable and
 * its transcript starts by itself, person by person.
 * 'nudge' (a file moved by hand): the measured places are kept, only files
 * whose place changed are written again, their tracks point at the new
 * files, and their words in the transcript move with them.
 * Either way every rebuilt file is measured again against the reference on
 * the built take (`checkMs`): 0 when the sound agrees with where it sits.
 */

export type JobMode = 'sync' | 'nudge';
const PLACE_EPS_SEC = 0.0005;
const GENERIC = 'These files could not be put together. Try again, or add them one after another.';

/** A failure whose message can be shown as it is. */
class Plain extends Error {}

interface Work { dir: string; locals: Map<number, string>; raws: Map<number, SoundReader & { close(): void }> }

async function localOf(w: Work, f: IMultitrackFile): Promise<string> {
  const have = w.locals.get(f.slot);
  if (have) return have;
  const local = await downloadFromR2(f.r2Key as string);
  w.locals.set(f.slot, local);
  return local;
}

async function soundOf(w: Work, slot: number, input: string): Promise<SoundReader> {
  const have = w.raws.get(slot);
  if (have) return have;
  const raw = path.join(w.dir, `sync-${slot}-${w.raws.size}.raw`);
  await decodeForSync(input, raw);
  const r = rawReader(raw);
  w.raws.set(slot, r);
  return r;
}

/** What the file holds, stored on its slot. Throws in plain words when it cannot be read. */
async function readFile(w: Work, f: IMultitrackFile): Promise<void> {
  const local = await localOf(w, f);
  const read = await probeMedia(local, 60_000);
  if (!read.ok) throw new Plain(`${f.name} could not be read. Export it again as MP4 or WAV and add it again.`);
  const p = read.probe;
  Object.assign(f, {
    kind: p.kind, durationSec: p.duration || (await measuredDuration(local, p.kind)), hasAudio: p.hasAudio,
    sampleRate: p.sampleRate, audioCodec: p.audioCodec, videoCodec: p.videoCodec, container: p.container,
    width: p.width, height: p.height, fps: p.fps,
  });
  if (!f.durationSec) throw new Plain(`${f.name} has no playable length.`);
  if (f.role === 'camera' && p.kind !== 'video') f.role = 'mic';
}

/** Places every file with sound on the reference's timeline; the rest stay at 0, not found. */
async function measureAll(w: Work, m: IMultitrack): Promise<void> {
  const withSound = m.files.filter((f) => f.hasAudio !== false);
  const inputs: SyncInput[] = [];
  for (const f of withSound) inputs.push({ id: String(f.slot), reader: await soundOf(w, f.slot, await localOf(w, f)) });
  const res = syncFiles(inputs);
  m.reference = Number(res.reference);
  for (const f of m.files) {
    const p = res.placements.find((x) => x.id === String(f.slot));
    Object.assign(f, p
      ? { found: p.found, startSec: p.map.start, k: p.map.k, driftPpm: p.driftPpm, confidence: p.confidence, via: p.via !== undefined ? Number(p.via) : undefined, reason: p.reason }
      : { found: false, startSec: 0, k: 1, driftPpm: 0, confidence: 0, reason: 'This file has no sound to sync by.' });
  }
}

/** Plays in the browser as it is (else it is written again even when it does not move). */
function playsAsIs(f: IMultitrackFile, picture: boolean): boolean {
  const audioOk = !f.hasAudio || ['aac', 'mp3', 'pcm_s16le', 'pcm_s24le'].includes(f.audioCodec ?? '');
  if (picture) return (f.container ?? '').includes('mp4') && f.videoCodec === 'h264' && (!f.hasAudio || f.audioCodec === 'aac');
  return audioOk && /mp3|mp4|wav/.test(f.container ?? '');
}

/** Writes one file at its place (or keeps the original) and stores it. */
async function build(w: Work, rec: IRecording, f: IMultitrackFile, at: AlignedFile, rev: number): Promise<Built> {
  const picture = f.role === 'camera' && f.kind === 'video';
  const durationSec = (f.durationSec ?? 0) * at.k + at.padSec;
  if (at.padSec <= PLACE_EPS_SEC && at.k === 1 && playsAsIs(f, picture) && !(f.kind === 'video' && !picture)) {
    return { key: f.r2Key as string, size: f.size, mimeType: f.mimeType ?? (picture ? 'video/mp4' : 'audio/mpeg'), picture, durationSec };
  }
  const local = await localOf(w, f);
  const colour = picture ? await probeColour(local) : undefined;
  const out = renderArgs(local, path.join(w.dir, `aligned-${f.slot}`), {
    picture, hasAudio: f.hasAudio !== false, sampleRate: f.sampleRate, audioCodec: f.audioCodec, padSec: at.padSec, k: at.k, ...(colour ? { colour } : {}),
  });
  await runFfmpeg(out.args);
  const file = out.args[out.args.length - 1];
  const key = `uploads/multitrack/${rec._id}/${f.slot}-r${rev}.${out.ext}`;
  const size = await putFileStreamed(key, file, out.mimeType);
  w.locals.set(1000 + f.slot, file);
  return { key, size, mimeType: out.mimeType, picture, durationSec };
}

/** Each rebuilt file against the reference, on the built take: how far its sound sits from where it was put, in ms. */
async function recheck(w: Work, m: IMultitrack, rebuilt: IMultitrackFile[], origin: number): Promise<void> {
  const ref = m.files.find((f) => f.slot === m.reference);
  if (!ref || ref.hasAudio === false) return;
  const refSound = await soundOf(w, ref.slot, await localOf(w, ref));
  for (const f of rebuilt) {
    if (f.hasAudio === false) continue;
    const builtPath = w.locals.get(1000 + f.slot) ?? (await localOf(w, f));
    const r = measurePair(refSound, await soundOf(w, 1000 + f.slot, builtPath));
    f.checkMs = r.found ? Math.round((origin - r.map.start) * 1e4) / 10 : undefined;
  }
}

async function place(w: Work, rec: IRecording, m: IMultitrack, mode: JobMode): Promise<{ durationSec: number; moved: Map<number, number> }> {
  const inTake = m.files.filter((f) => f.role !== 'sync');
  const plan = alignPlan(inTake.map((f) => ({ id: String(f.slot), durationSec: f.durationSec ?? 0, map: { start: f.startSec ?? 0, k: f.k ?? 1 }, nudgeSec: (f.nudgeMs ?? 0) / 1000 })));
  const origin = Math.min(...inTake.map((f) => (f.startSec ?? 0) + (f.nudgeMs ?? 0) / 1000));
  const rev = m.rev + 1;
  const rebuilt: IMultitrackFile[] = [];
  const moved = new Map<number, number>();
  const old: string[] = [];
  for (const f of inTake) {
    const at = plan.files.find((x) => x.id === String(f.slot)) as AlignedFile;
    const same = f.padSec !== undefined && Math.abs(f.padSec - at.padSec) <= PLACE_EPS_SEC && (f.appliedK ?? 1) === at.k;
    if (mode === 'nudge' && same) continue;
    if (f.padSec !== undefined) moved.set(f.slot, at.padSec - f.padSec);
    const built = await build(w, rec, f, at, rev);
    // A retried job finds the tracks an earlier attempt made before it failed.
    if (!f.trackIds?.length) f.trackIds = await existingTracks(String(rec._id), f.slot);
    if (f.trackIds?.length) await updateTracks(String(rec._id), f, built);
    else f.trackIds = await createTracks(rec, f, built);
    if (f.alignedKey && f.alignedKey !== f.r2Key && f.alignedKey !== built.key) old.push(f.alignedKey);
    Object.assign(f, { padSec: at.padSec, appliedK: at.k, alignedKey: built.key });
    rebuilt.push(f);
  }
  await recheck(w, m, rebuilt, origin);
  for (const key of old) await deleteObject(key).catch(() => false);
  m.rev = rev;
  return { durationSec: plan.durationSec, moved };
}

async function cleanup(w: Work): Promise<void> {
  for (const r of w.raws.values()) { try { r.close(); } catch { /* already closed */ } }
  for (const [slot, p] of w.locals) if (slot < 1000) await deleteTempFile(p);
  fs.rmSync(w.dir, { recursive: true, force: true });
}

async function failed(recordingId: string, mode: JobMode, message: string): Promise<void> {
  if (mode === 'sync') {
    await Recording.updateOne({ _id: recordingId }, { $set: { 'multitrack.state': 'error', 'multitrack.error': message, 'prep.state': 'error', 'prep.error': message, 'prep.doneAt': new Date(), status: 'error' } });
    await notifyUploadFailed(recordingId, message);
  } else {
    await Recording.updateOne({ _id: recordingId }, { $set: { 'multitrack.state': 'ready', 'multitrack.error': message } });
  }
}

export async function runMultitrack(recordingId: string, mode: JobMode): Promise<void> {
  const rec = await Recording.findById(recordingId);
  const m = rec?.multitrack ? (JSON.parse(JSON.stringify(rec.multitrack)) as IMultitrack) : null;
  if (!rec || !m) return;
  const w: Work = { dir: fs.mkdtempSync(path.join(os.tmpdir(), `multitrack-${recordingId}-`)), locals: new Map(), raws: new Map() };
  const started = Date.now();
  try {
    if (mode === 'sync') {
      for (const f of m.files) await readFile(w, f);
      await measureAll(w, m);
    }
    const { durationSec, moved } = await place(w, rec, m, mode);
    await Recording.updateOne({ _id: recordingId }, { $set: {
      multitrack: { ...m, state: 'ready', error: undefined, syncedAt: new Date() },
      duration: durationSec, status: 'ready',
      'prep.state': 'ready', 'prep.step': 'done', 'prep.editable': true, 'prep.editableAt': new Date(), 'prep.doneAt': new Date(),
    } });
    if (mode === 'nudge') await shiftWords(recordingId, m.files, moved);
    else { await notifyTakeReady(recordingId); await maybeAutoTranscribe(recordingId); }
    logger.info('Multitrack take built', { recordingId, mode, ms: Date.now() - started, files: m.files.map((f) => ({ slot: f.slot, found: f.found, padSec: f.padSec, driftPpm: f.driftPpm, confidence: f.confidence, checkMs: f.checkMs })) });
  } catch (error) {
    logger.warn('Multitrack take could not be built', { recordingId, mode, error: (error as Error).message });
    await failed(recordingId, mode, error instanceof Plain ? error.message : GENERIC);
    throw error;
  } finally {
    await cleanup(w);
  }
}
