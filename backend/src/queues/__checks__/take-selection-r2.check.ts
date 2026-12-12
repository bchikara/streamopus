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
 *  - the host's camera track is silent from the moment the mic was left out, loud before it (cut mid-take);
 *  - a screen left out all take is not assembled and its raw segment is deleted.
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
  await audioExtractionQueue.pause(true);
  await waveformQueue.pause(true);
  await Recording.createIndexes();

  const db = mongoose.connection.db;
  if (!db) throw new Error('no database');
  const host = new mongoose.Types.ObjectId();
  const guest = new mongoose.Types.ObjectId();
  const project = await Project.create({ userId: host, name: 'take-selection' });
  const session = new mongoose.Types.ObjectId();
  const other = new mongoose.Types.ObjectId();
  const takeId = `sel-take-${Date.now()}`;
  await db.collection('sessions').insertMany([
    { _id: session, userId: host, projectId: project._id, shareToken: `sel-a-${Date.now()}`, recordingTakes: [{ takeId, skip: [{ userId: guest, sources: ['camera', 'screen'] }], changes: [{ atMs: 2000, userId: host, source: 'mic', recorded: false }] }] },
    { _id: other, userId: host, projectId: project._id, shareToken: `sel-b-${Date.now()}`, recordingTakes: [] },
  ]);
  const r2Keys: string[] = [];
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'take-sel-'));

  async function segment(userId: mongoose.Types.ObjectId, sessionId: mongoose.Types.ObjectId, clientId: string, streamType: string, index: number, file: string): Promise<string> {
    const { key } = await R2FileManager.uploadToR2(file, 'video');
    r2Keys.push(key);
    await MultipartUpload.create({
      userId, projectId: project._id, sessionId, recordingClientId: clientId, streamType, segmentIndex: index, segmentStartMs: 0,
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
    await segment(guest, other, `${takeId}-elsewhere`, 'camera', 0, makeSegment(work, 'other.webm', 2));

    const fake = await call(guest, 'made-up-take', { streams: { camera: 1 } });
    ok('a made-up take id is refused at complete (never assembled)', fake.status === 409, fake);
    const elsewhere = await call(guest, `${takeId}-elsewhere`, { streams: { camera: 1 } });
    ok('a take id another session never stamped is refused at complete', elsewhere.status === 409, elsewhere);

    const h = await call(host, takeId, { streams: { camera: 1 }, name: 'Selection take' });
    const g = await call(guest, takeId, { streams: { camera: 1, screen: 1 }, name: 'Selection take' });
    ok('both parts of the real take accepted (202)', h.status === 202 && g.status === 202, { h, g });
    await Promise.all([h, g].map(async (x) => (await takeAssemblyQueue.getJob(String(x.body.jobId)))?.finished()));

    const recs = await Recording.find({ projectId: project._id });
    ok('one Recording only (the made-up and other-session takes made none)', recs.length === 1 && recs[0].tempRecordingId === takeId, recs.map((r) => r.tempRecordingId));
    const tracks = await Track.find({ recordingId: recs[0]?._id });
    const mine = (u: mongoose.Types.ObjectId) => tracks.filter((t) => String(t.participantId) === String(u));
    ok('the guest has no picture track (camera left out all take)', mine(guest).every((t) => t.type !== 'video'), mine(guest).map((t) => `${t.type}:${t.sourceType}`));
    ok('the guest\'s sound is kept (only the camera was left out)', mine(guest).some((t) => t.type === 'audio'), mine(guest).map((t) => t.type));
    ok('the guest\'s screen was not assembled', !tracks.some((t) => t.sourceId === `take-${guest}-screen`));
    ok('the guest\'s raw camera and screen segments are deleted from storage', !(await exists(guestCamKey)) && !(await exists(guestScreenKey)));

    const hostCam = mine(host).find((t) => t.type === 'video');
    ok('the host\'s camera track exists', Boolean(hostCam));
    if (hostCam) {
      const local = await R2FileManager.downloadFromR2(hostCam.s3Key);
      const before = volume(local, 0.3, 1.7);
      const after = volume(local, 2.4, 4.8);
      ok('loud before the mic was left out (0-2 s)', before > -25, before);
      ok('silent from the moment the mic was left out (2 s on)', after <= -90, after);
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
