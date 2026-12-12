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
 * in place (made before this fix), deleting it removes only the guest's own upload: the host's segments (rows and
 * stored files), markers and saved stream chat survive; and deleting the host's take still removes all of its own.
 * A plain take of one's own with no session still completes.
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
  const id = () => new mongoose.Types.ObjectId();

  const host = id();
  const guest = id();
  const session = id();
  const hostShow = await Project.create({ userId: host, name: 'Host show' });
  const guestShow = await Project.create({ userId: guest, name: 'Guest show' });
  const take = 'rec-1797000000000-host';
  const seg = (userId: unknown, projectId: unknown, sessionId: unknown, clientId: string, key: string) => ({
    userId, projectId, ...(sessionId ? { sessionId } : {}), recordingClientId: clientId, streamType: 'camera', segmentIndex: 0, segmentStartMs: 0,
    uploadId: `u-${key}`, key, bucket: 'b', fileName: 'f.webm', fileSize: 1, fileType: 'video', mimeType: 'video/webm', totalParts: 1, status: 'completed',
  });
  await MultipartUpload.create([
    seg(host, hostShow._id, session, take, 'uploads/video/host-cam.webm'),
    seg(guest, hostShow._id, session, take, 'uploads/video/guest-in-room.webm'),
    seg(guest, guestShow._id, null, take, 'uploads/video/attacker.webm'),
  ]);
  await Marker.create({ sessionId: session, takeId: take, atMs: 1000, userId: host });
  await StreamChatMessage.create({ sessionId: session, userId: host, takeId: take, takeMs: 5, mid: 'm1', platform: 'youtube', author: 'V', text: 'hi', at: new Date() });

  const call = async (userId: unknown, clientId: string) => {
    const { res, out } = fakeRes();
    await completeTake({ user: { userId: String(userId) }, params: { clientId }, body: { streams: { camera: 1 } } } as unknown as Request, res);
    return out;
  };
  const refused = await call(guest, take);
  t('complete refuses a take with no session that uses another account\'s take id', refused.status === 409, refused);
  t('and makes no Recording in the guest\'s show', !(await Recording.exists({ projectId: guestShow._id })));

  // The state before this fix let complete reach: a Recording in the guest's show under the host's take id.
  const forged = await Recording.create({ projectId: guestShow._id, tempRecordingId: take, name: 'Forged', duration: 0, status: 'ready', trackIds: [], tracks: [], participants: [] });
  await removeRecording(forged, guestShow);
  const left = await MultipartUpload.find({ recordingClientId: take }).select('key').lean<Array<{ key: string }>>();
  const keys = left.map((u) => u.key).sort();
  t('deleting it removes only the guest\'s own upload row', JSON.stringify(keys) === JSON.stringify(['uploads/video/guest-in-room.webm', 'uploads/video/host-cam.webm']), keys);
  t('and asks storage to delete only the guest\'s own file', !r2.deleted.has('uploads/video/host-cam.webm') && !r2.deleted.has('uploads/video/guest-in-room.webm') && r2.deleted.has('uploads/video/attacker.webm'), [...r2.deleted]);
  t('the host\'s markers survive', (await Marker.countDocuments({ takeId: take, sessionId: session })) === 1);
  t('the host\'s saved stream chat survives', (await StreamChatMessage.countDocuments({ takeId: take, sessionId: session })) === 1);

  const real = await Recording.create({ projectId: hostShow._id, sessionId: session, tempRecordingId: take, name: 'Host take', duration: 0, status: 'ready', trackIds: [], tracks: [], participants: [] });
  await removeRecording(real, hostShow);
  t('deleting the host\'s own take still removes all of its segments, markers and chat', (await MultipartUpload.countDocuments({ recordingClientId: take })) === 0
    && (await Marker.countDocuments({ takeId: take })) === 0 && (await StreamChatMessage.countDocuments({ takeId: take })) === 0
    && r2.deleted.has('uploads/video/host-cam.webm') && r2.deleted.has('uploads/video/guest-in-room.webm'));

  const solo = 'rec-1797000000001-solo';
  await MultipartUpload.create(seg(guest, guestShow._id, null, solo, 'uploads/video/solo.webm'));
  const own = await call(guest, solo);
  t('a take of one\'s own with no session still completes', own.status === 202, own);
}

main()
  .catch((error: Error) => { failed++; process.stdout.write(`FAIL ${error.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `${failed} failed\n` : 'take-purge-scope: all passed\n');
    process.exit(failed ? 1 : 0);
  });
