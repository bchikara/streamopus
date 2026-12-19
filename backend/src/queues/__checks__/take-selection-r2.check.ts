/**
 * Selective recording enforced at assembly (rec-selective-mixminus; utils/recordSelection.ts streamPlan,
 * queues/takeAssemblyQueue.ts planFor / withPlan / dropRawSegments, controllers/takeController.ts).
 *
 *   run:   npx tsx src/queues/__checks__/take-selection-r2.check.ts
 *   needs: local mongod (its own database), redis-server on PATH (its own, on a free port), ffmpeg, and R2 (or
 *          MinIO) credentials. Every R2 object it writes is deleted at the end.
 *
 * The real path: segments in storage + MultipartUpload rows (as any browser could send them) -> the take-complete
 * handler -> the take-assembly job -> tracks. The take's stamp leaves the guest's camera out all take and the
 * host's mic out from 2 s. Asserts:
 *  - the guest's camera never becomes a picture track (their sound is kept), and its raw segments are deleted;
 *  - the guest's uploads under a made-up take id, or under a take id another session of the show (the host's) never stamped, never reach a
 *    Recording or a track (complete refuses them);
 *  - left out at any moment = gone for the whole take: the host's mic left out at 2 s leaves their camera track
 *    with no sound at all; a guest left out of their camera for one second mid-take, whose segment claims a time
 *    far outside that second, has no picture in the take (forged timings change nothing);
 *  - a screen left out and never declared at complete is deleted from storage anyway (every stream type).
 */
import dotenv from 'dotenv';
dotenv.config();
import { execSync, spawn, spawnSync, type ChildProcess } from 'child_process';
import net from 'net';
import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import type { Request, Response } from 'express';

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  PASS ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` - ${JSON.stringify(detail)}` : ''}\n`); }
}

function fakeRes() {
  const out: { status: number; body: Record<string, unknown> } = { status: 200, body: {} };
  const res = { status(code: number) { out.status = code; return res; }, json(body: Record<string, unknown>) { out.body = body; return res; } };
  return { res: res as unknown as Response, out };
}

function makeSegment(dir: string, name: string, secs: number): string {
  const out = path.join(dir, name);
  execSync(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc=size=320x240:rate=30:duration=${secs} -f lavfi -i sine=frequency=330:duration=${secs} `
    + `-c:v libvpx -b:v 300k -deadline realtime -cpu-used 8 -c:a libopus -f webm "${out}"`);
  return out;
}

function volume(file: string, from: number, to: number): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(from), '-t', String(to - from), '-i', file, '-af', 'volumedetect', '-vn', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /max_volume: (-?[\d.]+|-inf) dB/.exec(r.stderr);
  return !m || m[1] === '-inf' ? -100 : Number(m[1]);
}

const freePort = () => new Promise<number>((resolve, reject) => {
  const srv = net.createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => { const { port } = srv.address() as net.AddressInfo; srv.close(() => resolve(port)); });
});

async function ownRedis(): Promise<ChildProcess> {
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  for (let i = 0; i < 50; i++) {
    const up = await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (up) return child;
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error('redis-server did not start');
}

let redis: ChildProcess | null = null;

async function main(): Promise<void> {
  redis = await ownRedis();
  await openCheckDb('take-selection');
  const { MultipartUpload } = await import('../../models/MultipartUpload');
  const { Recording, Project } = await import('../../models/Project');
  const { Track } = await import('../../models/Track');
  const { R2FileManager, deleteObject } = await import('../../services/r2Service');
  const { audioExtractionQueue } = await import('../audioExtractionQueue');
  const { waveformQueue } = await import('../waveformQueue');
  const { takeAssemblyQueue } = await import('../takeAssemblyQueue');
  const { completeTake } = await import('../../controllers/takeController');
  const { TAKE_PLACEHOLDER_NAME } = await import('../../services/takeSelection');
  await audioExtractionQueue.pause(true);
  await waveformQueue.pause(true);
  await Recording.createIndexes();

  const db = mongoose.connection.db;
  if (!db) throw new Error('no database');
  const host = new mongoose.Types.ObjectId();
  const guest = new mongoose.Types.ObjectId();
  const forger = new mongoose.Types.ObjectId();
  const project = await Project.create({ userId: host, name: 'take-selection' });
  const session = new mongoose.Types.ObjectId();
  const other = new mongoose.Types.ObjectId();
  const takeId = `sel-take-${Date.now()}`;
  await db.collection('sessions').insertMany([
    { _id: session, userId: host, projectId: project._id, shareToken: `sel-a-${Date.now()}`, recordingTakes: [{ takeId, skip: [{ userId: guest, sources: ['camera', 'screen'] }], changes: [{ atMs: 2000, userId: host, source: 'mic', recorded: false }, { atMs: 1000, userId: forger, source: 'camera', recorded: false }, { atMs: 2000, userId: forger, source: 'camera', recorded: true }] }] },
    { _id: other, userId: host, projectId: project._id, shareToken: `sel-b-${Date.now()}`, recordingTakes: [] },
  ]);
  // The take's Recording as the server's start makes it (services/takeSelection.ts stampTakeStart), bound to the session.
  await Recording.create({ projectId: project._id, sessionId: session, tempRecordingId: takeId, name: TAKE_PLACEHOLDER_NAME, duration: 0, status: 'processing', trackIds: [], tracks: [], participants: [] });
  const r2Keys: string[] = [];
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'take-sel-'));

  async function segment(userId: mongoose.Types.ObjectId, sessionId: mongoose.Types.ObjectId, clientId: string, streamType: string, index: number, file: string, startMs = 0): Promise<string> {
    const { key } = await R2FileManager.uploadToR2(file, 'video');
    r2Keys.push(key);
    await MultipartUpload.create({
      userId, projectId: project._id, sessionId, recordingClientId: clientId, streamType, segmentIndex: index, segmentStartMs: startMs,
      uploadId: `sel-${clientId}-${userId}-${streamType}-${index}-${sessionId}`, key, bucket: 'sel', fileName: path.basename(file),
      fileSize: fs.statSync(file).size, fileType: 'video', mimeType: 'video/webm', totalParts: 1, status: 'completed',
    });
    return key;
  }
  const exists = async (key: string) => R2FileManager.downloadFromR2(key).then(async (p) => { await R2FileManager.deleteTempFile(p); return true; }, () => false);
  const call = async (userId: mongoose.Types.ObjectId, clientId: string, body: Record<string, unknown>) => {
    const { res, out } = fakeRes();
    await completeTake({ user: { userId: String(userId) }, params: { clientId }, body } as unknown as Request, res);
    return out;
  };

  try {
    await segment(host, session, takeId, 'camera', 0, makeSegment(work, 'h.webm', 5));
    const guestCamKey = await segment(guest, session, takeId, 'camera', 0, makeSegment(work, 'g.webm', 4));
    const guestScreenKey = await segment(guest, session, takeId, 'screen', 0, makeSegment(work, 'gs.webm', 3));
    await segment(guest, session, 'made-up-take', 'camera', 0, makeSegment(work, 'fake.webm', 2));
    const forgedKey = await segment(forger, session, takeId, 'camera', 0, makeSegment(work, 'forged.webm', 3), 30_000);
    // A show editor's upload naming this take but no session (round 6): never assembled into it.
    const { key: looseKey } = await R2FileManager.uploadToR2(makeSegment(work, 'loose.webm', 2), 'video');
    r2Keys.push(looseKey);
    const editor = new mongoose.Types.ObjectId();
    await MultipartUpload.create({ userId: editor, projectId: project._id, recordingClientId: takeId, streamType: 'camera', segmentIndex: 0, segmentStartMs: 0, uploadId: `sel-loose-${takeId}`, key: looseKey, bucket: 'sel', fileName: 'loose.webm', fileSize: 1, fileType: 'video', mimeType: 'video/webm', totalParts: 1, status: 'completed' });
    await segment(guest, other, `${takeId}-elsewhere`, 'camera', 0, makeSegment(work, 'other.webm', 2));

    const fake = await call(guest, 'made-up-take', { streams: { camera: 1 } });
    ok('a made-up take id is refused at complete (never assembled)', fake.status === 409, fake);
    const elsewhere = await call(guest, `${takeId}-elsewhere`, { streams: { camera: 1 } });
    ok('a take id another session never stamped is refused at complete', elsewhere.status === 409, elsewhere);
    const loose = await call(editor, takeId, { streams: { camera: 1 } });
    ok('segments of a stamped take uploaded with no session are refused at complete', loose.status === 409, loose);

    const h = await call(host, takeId, { streams: { camera: 1 }, name: 'Selection take' });
    // The guest declares only their camera: the left-out screen they also uploaded is never declared.
    const g = await call(guest, takeId, { streams: { camera: 1 }, name: 'Selection take' });
    const f = await call(forger, takeId, { streams: { camera: 1 }, name: 'Selection take' });
    ok('every part of the real take accepted (202)', h.status === 202 && g.status === 202 && f.status === 202, { h, g, f });
    await Promise.all([h, g, f].map(async (x) => (await takeAssemblyQueue.getJob(String(x.body.jobId)))?.finished()));

    const recs = await Recording.find({ projectId: project._id });
    ok('one Recording only (the made-up and other-session takes made none)', recs.length === 1 && recs[0].tempRecordingId === takeId, recs.map((r) => r.tempRecordingId));
    const tracks = await Track.find({ recordingId: recs[0]?._id });
    const mine = (u: mongoose.Types.ObjectId) => tracks.filter((t) => String(t.participantId) === String(u));
    ok('the guest has no picture track (camera left out all take)', mine(guest).every((t) => t.type !== 'video'), mine(guest).map((t) => `${t.type}:${t.sourceType}`));
    ok('the guest\'s sound is kept (only the camera was left out)', mine(guest).some((t) => t.type === 'audio'), mine(guest).map((t) => t.type));
    ok('the guest\'s screen was not assembled', !tracks.some((t) => t.sourceId === `take-${guest}-screen`));
    ok('the guest\'s raw camera segment is deleted from storage', !(await exists(guestCamKey)));
    ok('an undeclared stream type from a left-out guest (their screen) is deleted too', !(await exists(guestScreenKey)));
    ok('a guest left out mid-take with forged timings has no picture in the take', mine(forger).every((t) => t.type !== 'video') && !(await exists(forgedKey)), mine(forger).map((t) => t.type));

    const hostCam = mine(host).find((t) => t.type === 'video');
    ok('the host\'s camera track exists', Boolean(hostCam));
    ok('the host\'s mic, left out mid-take, gives no extracted voice track', !tracks.some((t) => t.sourceId === `take-${host}-camera-audio`));
    if (hostCam) {
      const local = await R2FileManager.downloadFromR2(hostCam.s3Key);
      const whole = volume(local, 0, 4.9);
      ok('a mic left out mid-take yields no audio anywhere in the take (not even before)', whole <= -90, whole);
      await R2FileManager.deleteTempFile(local);
    }
  } finally {
    const recIds = (await Recording.find({ projectId: project._id })).map((r) => r._id);
    const trackKeys = (await Track.find({ recordingId: { $in: recIds } })).map((t) => t.s3Key).filter((k) => k && !k.startsWith('pending'));
    await Promise.all([...r2Keys, ...trackKeys].map((k) => deleteObject(k).catch(() => false)));
    await Track.deleteMany({ recordingId: { $in: recIds } });
    await Recording.deleteMany({ _id: { $in: recIds } });
    fs.rmSync(work, { recursive: true, force: true });
    await Promise.all([takeAssemblyQueue.close(), audioExtractionQueue.close(), waveformQueue.close()]);
    await closeCheckDb();
  }
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  redis?.kill();
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  process.stderr.write(`check crashed: ${(err as Error).stack}\n`);
  redis?.kill();
  process.exit(1);
});
