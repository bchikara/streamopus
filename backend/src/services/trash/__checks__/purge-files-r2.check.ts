/**
 * Delete forever removes every stored file, against real storage (R2 or MinIO).
 *
 *   run:   npx tsx src/services/trash/__checks__/purge-files-r2.check.ts
 *   needs: Mongo (its own database, utils/__checks__/checkDb), Redis (queued jobs of a take are
 *          cancelled), and R2 or MinIO keys (R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
 *          R2_BUCKET_NAME). Every object it writes is removed at the end.
 *
 * What stayed behind before (edit-export.check.ts "every stored file of them", 7 files):
 * - a take deleted forever (removeRecording) deleted its Export rows BEFORE purgeRecordingData,
 *   whose purgeExports then found no rows: every export file of the take stayed in storage;
 * - covers made in the thumbnail designer (thumbnails/custom/) of an export and of an edit were
 *   never deleted (purgeExports and purgeEditRows ignored `thumbnail`), and those of a take and its
 *   clips were filtered out by recordingPurge (it deleted uploads/ keys only).
 * Cases: an edit in the Trash deleted forever (its export's files incl. captions, the export's
 * cover, the edit's cover); a take in the Trash deleted forever (its track, its cover, its clip's
 * cover, its edit's cover, its edit's export files and cover); a take's restore keeps everything.
 */
import dotenv from 'dotenv';
dotenv.config();
import crypto from 'crypto';
import mongoose from 'mongoose';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('purge-files');

let failed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (!ok) failed++;
  process.stdout.write(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : ` (${JSON.stringify(detail)})`}\n`);
}

const oid = () => new mongoose.Types.ObjectId();
const written: string[] = [];

async function load() {
  return {
    P: await import('../../../models/Project'), Clip: (await import('../../../models/Clip')).Clip, Track: (await import('../../../models/Track')).Track,
    r2: await import('../../r2Service'), storage: await import('../../export/storage'),
    moves: await import('../moves'), purge: await import('../purge'),
  };
}
type M = Awaited<ReturnType<typeof load>>;

async function put(m: M, key: string): Promise<string> {
  await m.r2.putBuffer(key, Buffer.alloc(256, 7), 'application/octet-stream');
  written.push(key);
  return key;
}
const cover = (m: M) => put(m, `thumbnails/custom/${crypto.randomUUID()}.jpg`);
const left = async (m: M, keys: string[]): Promise<string[]> => {
  const out: string[] = [];
  for (const k of keys) if ((await m.storage.storedSize(k)) !== null) out.push(k);
  return out;
};

/** A show with one take; the take's edit with a cover; the edit's ready export (video + SRT) with a cover. */
async function seed(m: M, user: mongoose.Types.ObjectId, tag: string) {
  const show = await m.P.Project.create({ userId: user, name: `purge ${tag}`, recordings: [], edits: [], exports: [] });
  const take = await m.P.Recording.create({ projectId: show._id, name: `take ${tag}`, duration: 10, status: 'ready', tracks: [], participants: [], trackIds: [], thumbnail: await cover(m) });
  const edit = await m.P.Edit.create({ projectId: show._id, recordingId: take._id, userId: user, name: `edit ${tag}`, timeline: { v: 1, clips: [] }, duration: 10, thumbnail: await cover(m) });
  const base = `uploads/exports/${user}/${oid()}`;
  const files = [await put(m, `${base}/a-0.mp4`), await put(m, `${base}/a-1.srt`)];
  const exp = await m.P.Export.create({
    projectId: show._id, recordingId: take._id, editId: edit._id, userId: user, name: 'x', format: 'mp4', status: 'ready', kind: 'video',
    files: files.map((key) => ({ key, name: key.split('/').pop(), sizeBytes: 256, contentType: 'application/octet-stream' })), thumbnail: await cover(m),
  });
  await m.P.Project.updateOne({ _id: show._id }, { $push: { recordings: take._id, edits: edit._id, exports: exp._id } });
  return { show, take, edit, exp, files };
}

async function editForever(m: M, user: mongoose.Types.ObjectId): Promise<void> {
  const s = await seed(m, user, 'edit');
  const keys = [...s.files, s.edit.thumbnail as string, s.exp.thumbnail as string];
  await m.moves.trashEdit(s.edit._id, String(user));
  check((await left(m, keys)).length === keys.length, 'edit in the Trash: its files and covers are kept');
  check(await m.purge.purgeEdit(s.edit._id), 'edit deleted forever');
  check(!(await m.P.Export.exists({ _id: s.exp._id })) && !(await m.P.Edit.exists({ _id: s.edit._id })), 'its rows are gone');
  const still = await left(m, keys);
  check(still.length === 0, 'its export files (video and captions), the export cover and the edit cover are gone', still);
  check((await left(m, [s.take.thumbnail as string])).length === 1, 'the take it was made from keeps its cover');
}

async function takeForever(m: M, user: mongoose.Types.ObjectId): Promise<void> {
  const s = await seed(m, user, 'take');
  const trackKey = await put(m, `uploads/check-purge/${process.pid}/${oid()}.webm`);
  // Written without validation: only the stored key matters here.
  await m.Track.collection.insertOne({ recordingId: s.take._id, type: 'video', sourceType: 'camera', sourceName: 'Cam', status: 'ready', s3Key: trackKey });
  const clip = await m.Clip.create({
    recordingId: s.take._id, projectId: s.show._id, userId: user, startSec: 1, endSec: 4, transcript: 't', title: 'c',
    score: 50, signals: { paceRatio: 1, hookCount: 0, questionCount: 0, meanConfidence: 0.9, durationSec: 3 }, status: 'suggested', detectorVersion: 'check', thumbnail: await cover(m),
  });
  const keys = [...s.files, s.edit.thumbnail as string, s.exp.thumbnail as string, s.take.thumbnail as string, trackKey, clip.thumbnail as string];
  await m.moves.trashTake(s.take._id, String(user));
  check((await left(m, keys)).length === keys.length, 'take in the Trash: every file kept');
  await m.moves.restoreTake(s.take._id);
  check((await left(m, keys)).length === keys.length && (await m.P.Export.exists({ _id: s.exp._id })) !== null, 'restored: every file and export still there');
  await m.moves.trashTake(s.take._id, String(user));
  check(await m.purge.purgeTake(s.take._id), 'take deleted forever');
  check(!(await m.P.Export.exists({ recordingId: s.take._id })) && !(await m.P.Edit.exists({ recordingId: s.take._id })), 'its edits and exports are gone');
  const still = await left(m, keys);
  check(still.length === 0, "its track, cover, clip cover, edit cover and its edit's export files and cover are gone", still);
}

async function main(): Promise<void> {
  await openCheckDb('purge-files');
  const m = await load();
  const user = oid();
  try {
    await editForever(m, user);
    await takeForever(m, user);
  } finally {
    for (const k of written) await m.r2.deleteObject(k).catch(() => undefined);
    await closeCheckDb();
  }
}

main()
  .catch((e: Error) => { failed++; process.stdout.write(`  FAIL threw: ${e.stack ?? e.message}\n`); })
  .finally(() => {
    process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
    process.exit(failed ? 1 : 0);
  });
