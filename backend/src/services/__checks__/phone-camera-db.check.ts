/**
 * "Use your phone as a camera" (services/phoneCamera.ts) against a real Mongo:
 *
 * - only someone on the running show gets a link; a new link turns the older off
 * - a link is spent once (a second claim, or two racing claims, get nothing)
 * - the device key opens the phone; it acts for its owner in that session only
 * - the take the phone records: the host's running take, not a backstage guest's,
 *   never an audio-only take, never when the webinar keeps guests' local copies off
 * - turned off when its owner leaves, is removed, or the session ends
 * - on stage: seated right after its owner in the stage state, and only then
 *
 *   run:   npx tsx src/services/__checks__/phone-camera-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server). Own database and own
 *          throwaway redis-server, both gone at the end.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import mongoose from 'mongoose';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
  });
}

async function throwawayRedis(): Promise<ChildProcess> {
  if (spawnSync('redis-server', ['--version']).status !== 0) throw new Error('redis-server is not installed; this check never uses a shared Redis');
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  for (let i = 0; i < 50; i++) {
    const up = await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (up) return child;
    await pause(100);
  }
  throw new Error('throwaway redis did not start');
}

process.env.MONGODB_URI = checkDbUri('phone-camera');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
// Nothing to reach: the room removals fail quietly.
process.env.LIVEKIT_WS_URL = 'ws://127.0.0.1:1';

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('phone-camera');
  try {
    const { default: Session } = await import('../../models/Session');
    const { PhoneCamera } = await import('../../models/PhoneCamera');
    const pc = await import('../phoneCamera');
    const { readStageState } = await import('../stageState');
    const { default: SessionStateService } = await import('../SessionStateService');
    await Promise.all([Session.init(), PhoneCamera.init()]);

    const host = new mongoose.Types.ObjectId();
    const guest = new mongoose.Types.ObjectId();
    const stranger = new mongoose.Types.ObjectId();
    const projectId = new mongoose.Types.ObjectId();
    const s = await Session.create({
      userId: host, projectId, name: 'Phone show', date: new Date(), startTime: '15:00', endTime: '16:00', timezone: 'UTC', status: 'active',
      crew: [{ userId: guest, name: 'Gus', role: 'guest' }],
    });
    const sid = String(s._id);

    check((await pc.createCameraLink(String(stranger), sid)) === null, 'someone not on the show gets no link');
    const first = await pc.createCameraLink(String(host), sid);
    const link = await pc.createCameraLink(String(host), sid);
    check(Boolean(first && link), 'the host gets a link');
    check((await pc.claimCameraLink(first!.token)) === null, 'a newer link turns the older one off');
    const [a, b] = await Promise.all([pc.claimCameraLink(link!.token), pc.claimCameraLink(link!.token)]);
    check([a, b].filter(Boolean).length === 1, 'two phones racing one link: one wins', { a: Boolean(a), b: Boolean(b) });
    const key = (a ?? b)!.key;
    check((await pc.claimCameraLink(link!.token)) === null, 'the link cannot be used again');
    check((await pc.claimCameraLink({ $ne: '' })) === null && (await pc.openCamera({ $ne: '' })) === null, 'operator objects are refused');

    const grant = await pc.openCamera(key);
    check(grant?.userId === String(host) && grant.sessionId === sid && grant.role === 'host', 'the key opens the phone for its owner and session', grant && { u: grant.userId, r: grant.role });
    check((await pc.myCamera(String(host), sid))?.state === 'connected', 'the studio sees it connected');

    check((await pc.phoneTake(grant!)) === null, 'no take running: nothing to record');
    await Session.updateOne({ _id: sid }, { $set: { recordingActive: true, activeRecordingId: 'take-1', recordingStartTime: new Date(), recordingQuality: { videoQuality: '1080p', audioQuality: 'high' } } });
    const take = await pc.phoneTake((await pc.openCamera(key))!);
    check(take?.id === 'take-1' && take.videoQuality === '1080p', 'the host phone records the running take', take);
    check((await pc.openCamera(key))?.takes.join() === 'take-1', 'the take is remembered as one this phone may upload to');
    await Session.updateOne({ _id: sid }, { $set: { audioOnlyTakeIds: ['take-1'] } });
    check((await pc.phoneTake((await pc.openCamera(key))!)) === null, 'never in an audio-only take');
    await Session.updateOne({ _id: sid }, { $unset: { audioOnlyTakeIds: 1 } });

    // A guest's phone: backstage records nothing; on stage it does.
    const gLink = await pc.createCameraLink(String(guest), sid);
    const gKey = (await pc.claimCameraLink(gLink!.token))!.key;
    check((await pc.phoneTake((await pc.openCamera(gKey))!)) === null, 'a backstage guest\'s phone does not record');
    await Session.updateOne({ _id: sid }, { $addToSet: { stage: guest } });
    check((await pc.phoneTake((await pc.openCamera(gKey))!))?.id === 'take-1', 'a guest on stage: the phone records');

    // On stage: right after the owner, only while the owner is on stage.
    check(await pc.setCameraOnStage(sid, String(guest), true), 'the crew puts the guest phone on stage');
    let st = await readStageState(sid);
    check(st?.stage.join() === [String(host), String(guest), `phone:${guest}`].join(), 'stage seats the phone after its owner', st?.stage);
    check(st?.order.includes(`phone:${guest}`) === true, 'order has the phone seat');
    await Session.updateOne({ _id: sid }, { $pull: { stage: guest } });
    st = await readStageState(sid);
    check(!st?.stage.includes(`phone:${guest}`), 'owner backstage: the phone is not drawn', st?.stage);
    check(!(await pc.setCameraOnStage(sid, String(stranger), true)), 'no phone, nothing to put on stage');

    // Leaving, removal, session end.
    await pc.revokeCameras({ sessionId: sid, userId: String(guest) }, 'left');
    check((await pc.openCamera(gKey)) === null, 'the owner left: the phone is off');
    check((await pc.phonesOnStage(sid)).length === 0, 'off stage once turned off');
    const g2 = await pc.createCameraLink(String(guest), sid);
    const g2Key = (await pc.claimCameraLink(g2!.token))!.key;
    await Session.updateOne({ _id: sid }, { $addToSet: { removed: guest }, $pull: { crew: { userId: guest } } });
    check((await pc.openCamera(g2Key)) === null, 'the owner was removed: the phone is refused');
    check((await PhoneCamera.findOne({ userId: guest, revokedAt: { $exists: false } })) === null, 'and turned off for good');

    await SessionStateService.updateSessionStatus(sid, 'ended');
    for (let i = 0; i < 20 && (await pc.openCamera(key)); i++) await pause(50);
    check((await pc.openCamera(key)) === null, 'the session ended: the host phone is off');
    check((await pc.createCameraLink(String(host), sid)) === null, 'no new link for an ended session');
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`phone-camera-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`phone-camera-db crashed: ${(e as Error).stack}\n`); process.exit(1); });
