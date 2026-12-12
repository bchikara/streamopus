/**
 * A take id seen in the studio never reaches another account's take (security review 2026-12-12;
 * controllers/takeController.ts looseTakeShared, services/recordingPurge.ts takeScope), against a real Mongo.
 *
 *   run:   npx tsx src/services/__checks__/take-purge-scope-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017; its own database, dropped at the end) and Redis
 *          (REDIS_HOST/REDIS_PORT; the delete path clears waveform caches). R2 is stubbed (no network).
 *
 * The attack: a guest in the host's studio learns the host's take id from the recording-started broadcast,
 * uploads a segment under that id to a show of their own with no session, completes it, then deletes it.
 * Asserts: complete refuses that take (409, no Recording made in the guest's show); even with such a Recording
 * in place (made before this fix), deleting it removes none of the host's segments (rows and stored files),
 * markers or saved stream chat; and deleting the host's take still removes all of its own. A plain take of one's own
 * with no session still completes, completes again after being moved to another show, and deleting it after the
 * move still removes its raw segments (uploads keep the show they were made in).
 */
import dotenv from 'dotenv';
dotenv.config();
import type { Request, Response } from 'express';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import { stubR2 } from './accountSeed';

process.env.MONGODB_URI = checkDbUri('take-purge-scope');

let failed = 0;
const t = (name: string, ok: boolean, extra: unknown = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

function fakeRes(): { res: Response; out: { status: number; body: Record<string, unknown> } } {
  const out = { status: 200, body: {} as Record<string, unknown> };
  const res = { status(code: number) { out.status = code; return this; }, json(b: Record<string, unknown>) { out.body = b; return this; } };
  return { res: res as unknown as Response, out };
}

async function main(): Promise<void> {
  await openCheckDb('take-purge-scope');
  const r2 = stubR2();
  const mongoose = (await import('mongoose')).default;
  const { MultipartUpload } = await import('../../models/MultipartUpload');
  const { Project, Recording } = await import('../../models/Project');
  const Marker = (await import('../../models/Marker')).default;
  const { StreamChatMessage } = await import('../../models/StreamChatMessage');
  const { completeTake } = await import('../../controllers/takeController');
  const { removeRecording } = await import('../recordingDelete');
  // Assembly jobs are queued, never run here: a job running between the complete calls (it makes its Recording in the
  // show the take was made in) would race the move below.
  const { takeAssemblyQueue } = await import('../../queues/takeAssemblyQueue');
  await takeAssemblyQueue.pause(true);
  const id = () => new mongoose.Types.ObjectId();

  const host = id();
  const guest = id();
  // In the room too, keeping no local copy of their own (so none of their segments sit under the host's session).
  const attacker = id();
  const session = id();
  const hostShow = await Project.create({ userId: host, name: 'Host show' });
  const guestShow = await Project.create({ userId: attacker, name: 'Attacker show' });
  // Unique per run: an assembly job left queued by an earlier run must never land on this run's takes.
  const run = Date.now();
  const take = `rec-${run}-host`;
  const seg = (userId: unknown, projectId: unknown, sessionId: unknown, clientId: string, key: string) => ({
    userId, projectId, ...(sessionId ? { sessionId } : {}), recordingClientId: clientId, streamType: 'camera', segmentIndex: 0, segmentStartMs: 0,
    uploadId: `u-${key}`, key, bucket: 'b', fileName: 'f.webm', fileSize: 1, fileType: 'video', mimeType: 'video/webm', totalParts: 1, status: 'completed',
  });
  await MultipartUpload.create([
    seg(host, hostShow._id, session, take, 'uploads/video/host-cam.webm'),
    seg(guest, hostShow._id, session, take, 'uploads/video/guest-in-room.webm'),
    seg(attacker, guestShow._id, null, take, 'uploads/video/attacker.webm'),
  ]);
  await Marker.create({ sessionId: session, takeId: take, atMs: 1000, userId: host });
  await StreamChatMessage.create({ sessionId: session, userId: host, takeId: take, takeMs: 5, mid: 'm1', platform: 'youtube', author: 'V', text: 'hi', at: new Date() });

  const call = async (userId: unknown, clientId: string) => {
    const { res, out } = fakeRes();
    await completeTake({ user: { userId: String(userId) }, params: { clientId }, body: { streams: { camera: 1 } } } as unknown as Request, res);
    return out;
  };
  const refused = await call(attacker, take);
  t('complete refuses a take with no session that uses another account\'s take id', refused.status === 409, refused);
  t('and makes no Recording in the guest\'s show', !(await Recording.exists({ projectId: guestShow._id })));

  // The state before this fix let complete reach: a Recording in the guest's show under the host's take id.
  const forged = await Recording.create({ projectId: guestShow._id, tempRecordingId: take, name: 'Forged', duration: 0, status: 'ready', trackIds: [], tracks: [], participants: [] });
  await removeRecording(forged, guestShow);
  const left = await MultipartUpload.find({ recordingClientId: take, sessionId: session }).select('key').lean<Array<{ key: string }>>();
  const keys = left.map((u) => u.key).sort();
  t('deleting it keeps every segment row of the host\'s take', JSON.stringify(keys) === JSON.stringify(['uploads/video/guest-in-room.webm', 'uploads/video/host-cam.webm']), keys);
  t('and asks storage to delete none of the host\'s take\'s files', !r2.deleted.has('uploads/video/host-cam.webm') && !r2.deleted.has('uploads/video/guest-in-room.webm'), [...r2.deleted]);
  await MultipartUpload.deleteMany({ key: 'uploads/video/attacker.webm' });
  t('the host\'s markers survive', (await Marker.countDocuments({ takeId: take, sessionId: session })) === 1);
  t('the host\'s saved stream chat survives', (await StreamChatMessage.countDocuments({ takeId: take, sessionId: session })) === 1);

  const real = await Recording.create({ projectId: hostShow._id, sessionId: session, tempRecordingId: take, name: 'Host take', duration: 0, status: 'ready', trackIds: [], tracks: [], participants: [] });
  await removeRecording(real, hostShow);
  t('deleting the host\'s own take still removes all of its segments, markers and chat', (await MultipartUpload.countDocuments({ recordingClientId: take })) === 0
    && (await Marker.countDocuments({ takeId: take })) === 0 && (await StreamChatMessage.countDocuments({ takeId: take })) === 0
    && r2.deleted.has('uploads/video/host-cam.webm') && r2.deleted.has('uploads/video/guest-in-room.webm'));

  const solo = `rec-${run}-solo`;
  await MultipartUpload.create(seg(attacker, guestShow._id, null, solo, 'uploads/video/solo.webm'));
  const own = await call(attacker, solo);
  t('a take of one\'s own with no session still completes', own.status === 202, own);
  const otherShow = await Project.create({ userId: attacker, name: 'Attacker second show' });
  await Recording.updateOne({ tempRecordingId: solo }, { $set: { projectId: otherShow._id } });
  const again = await call(attacker, solo);
  t('and completes again after it was moved to another show', again.status === 202, again);
  const moved = await Recording.findOne({ tempRecordingId: solo });
  if (!moved) throw new Error('no solo take');
  await removeRecording(moved, otherShow);
  t('deleting the moved take still removes its raw segment (row and file)', !(await MultipartUpload.exists({ recordingClientId: solo })) && r2.deleted.has('uploads/video/solo.webm'), [...r2.deleted]);
}

main()
  .catch((error: Error) => { failed++; process.stdout.write(`FAIL ${error.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `${failed} failed\n` : 'take-purge-scope: all passed\n');
    process.exit(failed ? 1 : 0);
  });
