/**
 * End-to-end check for studio take assembly (docs/STUDIO_FUNCTIONAL_GAPS.md S-1, slice 3).
 *
 *   run:  npx tsx src/queues/__checks__/take-assembly.check.ts
 *   needs: local mongod on :27017 (a database of its own, utils/__checks__/checkDb),
 *          redis-server on PATH (it starts its own on a free port: on the shared Redis a
 *          running API's take-assembly worker takes these jobs and fails them against its
 *          own database), ffmpeg, and the R2 credentials in .env. Every R2 object it writes
 *          is deleted at the end, pass or fail.
 *
 * Drives the REAL path: the take-complete HTTP handler (409 on a gap, 202
 * otherwise) → the take-assembly Bull job → R2 download → ffmpeg stitch → R2
 * upload → one Recording with a track per participant per stream. Downstream
 * queues are paused locally so the cascade is queued but not run.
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
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const near = (a: number, b: number, tol = 0.5) => Math.abs(a - b) <= tol;

function fakeRes() {
  const out: { status: number; body: Record<string, unknown> } = { status: 200, body: {} };
  const res = {
    status(code: number) { out.status = code; return res; },
    json(body: Record<string, unknown>) { out.body = body; return res; },
  };
  return { res: res as unknown as Response, out };
}

function makeSegment(dir: string, name: string, secs: number, size: string, audio: boolean): string {
  const out = path.join(dir, name);
  const a = audio ? `-f lavfi -i sine=frequency=330:duration=${secs}` : '';
  execSync(
    `ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc=size=${size}:rate=30:duration=${secs} ${a} ` +
    `-c:v libvpx -b:v 300k -deadline realtime -cpu-used 8 ${audio ? '-c:a libopus' : ''} -f webm pipe:1 > "${out}"`,
    { shell: '/bin/sh' },
  );
  return out;
}

const freePort = () => new Promise<number>((resolve, reject) => {
  const srv = net.createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => {
    const { port } = srv.address() as net.AddressInfo;
    srv.close(() => resolve(port));
  });
});

/** Its own redis-server, so no other process's workers see this check's jobs. Read before the queues are imported. */
async function ownRedis(): Promise<ChildProcess> {
  if (spawnSync('redis-server', ['--version']).status !== 0) throw new Error('redis-server is not on PATH (brew install redis / apt install redis-server)');
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    const up = await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (up) return child;
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error(`redis-server did not start on ${port}`);
}

let redis: ChildProcess | null = null;

async function main() {
  redis = await ownRedis();
  await openCheckDb('take-assembly');
  const { MultipartUpload } = await import('../../models/MultipartUpload');
  const { Recording, Project } = await import('../../models/Project');
  const { Track } = await import('../../models/Track');
  const { R2FileManager, deleteObject } = await import('../../services/r2Service');
  const { audioExtractionQueue } = await import('../audioExtractionQueue');
  const { waveformQueue } = await import('../waveformQueue');
  const { takeAssemblyQueue } = await import('../takeAssemblyQueue');
  const { completeTake, getTakeStatus } = await import('../../controllers/takeController');
  const { setTakePart } = await import('../../services/takeParts');
  const { default: Session } = await import('../../models/Session');
  const { stampTakeStart } = await import('../../services/takeSelection');

  // Queue the cascade, never run it here: it would chew on throwaway data.
  await audioExtractionQueue.pause(true);
  await waveformQueue.pause(true);
  await Recording.createIndexes();

  const host = new mongoose.Types.ObjectId();
  const guest = new mongoose.Types.ObjectId();
  const project = await Project.create({ userId: host, name: 'take-assembly e2e' });
  // A take with a guest is always a session's (a take with no session is its maker's alone: takeController looseTakeShared).
  const session = await Session.create({ userId: host, projectId: project._id, name: 'take-assembly e2e', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC' });
  const takeId = `e2e-take-${Date.now()}`;
  const gapTakeId = `${takeId}-gap`;
  // Both takes started the way the server starts one (services/takeSelection.ts stampTakeStart): stamped and bound.
  for (const t of [takeId, gapTakeId]) await stampTakeStart({ sessionId: String(session._id), projectId: project._id, takeId: t, startedAt: new Date() });
  const r2Keys: string[] = [];
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'take-e2e-'));

  async function segment(userId: mongoose.Types.ObjectId, clientId: string, streamType: string, index: number, file: string, startMs: number) {
    const { key } = await R2FileManager.uploadToR2(file, 'video');
    r2Keys.push(key);
    await MultipartUpload.create({
      userId, projectId: project._id, sessionId: session._id, recordingClientId: clientId, streamType, segmentIndex: index, segmentStartMs: startMs,
      uploadId: `e2e-${clientId}-${userId}-${streamType}-${index}`, key, bucket: 'e2e', fileName: path.basename(file),
      fileSize: fs.statSync(file).size, fileType: 'video', mimeType: 'video/webm', totalParts: 1, status: 'completed',
    });
  }

  try {
    process.stdout.write('\nsetup: host camera 3s+2s, host screen 2s (no audio), guest camera 2s\n');
    await segment(host, takeId, 'camera', 0, makeSegment(work, 'h-cam0.webm', 3, '640x360', true), 0);
    await segment(host, takeId, 'camera', 1, makeSegment(work, 'h-cam1.webm', 2, '640x360', true), 4200);
    await segment(host, takeId, 'screen', 0, makeSegment(work, 'h-scr0.webm', 2, '1280x720', false), 0);
    await segment(guest, takeId, 'camera', 0, makeSegment(work, 'g-cam0.webm', 2, '640x360', true), 0);
    // A take with a hole: segments 0 and 2, no 1.
    await segment(host, gapTakeId, 'camera', 0, makeSegment(work, 'gap0.webm', 1, '640x360', true), 0);
    await segment(host, gapTakeId, 'camera', 2, makeSegment(work, 'gap2.webm', 1, '640x360', true), 2000);

    const call = async (userId: mongoose.Types.ObjectId, clientId: string, body: Record<string, unknown>) => {
      const { res, out } = fakeRes();
      await completeTake({ user: { userId: String(userId) }, params: { clientId }, body } as unknown as Request, res);
      return out;
    };

    process.stdout.write('\n1. take-complete handler\n');
    const gap = await call(host, gapTakeId, { streams: { camera: 3 } });
    ok('a take with a missing segment is refused with 409', gap.status === 409, gap);
    ok('the 409 names the missing index', JSON.stringify((gap.body as { missing?: unknown }).missing) === '{"camera":[1]}', gap.body);
    const bad = await call(host, takeId, { streams: { webcam: 1 } });
    ok('an unknown stream name is a 400', bad.status === 400, bad);
    const stranger = await call(new mongoose.Types.ObjectId(), takeId, { streams: { camera: 1 } });
    ok('someone else cannot complete this take (no segments of theirs)', stranger.status === 404, stranger);
    const hostCall = await call(host, takeId, { streams: { camera: 2, screen: 1 }, name: 'E2E take' });
    const guestCall = await call(guest, takeId, { streams: { camera: 1 }, name: 'E2E take' });
    ok('host and guest takes accepted (202)', hostCall.status === 202 && guestCall.status === 202, { hostCall, guestCall });

    process.stdout.write('\n2. assembly job\n');
    const jobs = await Promise.all([
      takeAssemblyQueue.getJob(String(hostCall.body.jobId)), takeAssemblyQueue.getJob(String(guestCall.body.jobId)),
    ]);
    const results = await Promise.all(jobs.map((j) => j!.finished()));
    ok('both jobs finished on the SAME recording', results[0].recordingId === results[1].recordingId, results);

    const recs = await Recording.find({ tempRecordingId: takeId });
    const rec = recs[0];
    ok('exactly one Recording for the take', recs.length === 1, recs.length);
    ok('recording is ready, named, linked to the session take', rec?.status === 'ready' && rec?.name === 'E2E take');
    // Host camera: 3s, a 1.2s outage (segment 1 starts at 4.2s), then 2s = 6.2s with the gap kept, so it stays in sync.
    ok('duration is the longest track (~6s, outage kept)', near(rec?.duration ?? 0, 6.2, 1), rec?.duration);
    const parts = (rec as unknown as { takeParts?: Record<string, { status: string }> })?.takeParts ?? {};
    ok('each participant has their own part, both ready', Object.keys(parts).length === 2 && Object.values(parts).every((x) => x.status === 'ready'), JSON.stringify(parts));

    const tracks = await Track.find({ recordingId: rec._id });
    const by = (id: string) => tracks.find((t) => t.sourceId === id);
    const hostCam = by(`take-${host}-camera`);
    const hostScr = by(`take-${host}-screen`);
    const guestCam = by(`take-${guest}-camera`);
    ok('host camera track: video, ready, ~6.2s (the 1.2s outage padded)', !!hostCam && hostCam.type === 'video' && hostCam.status === 'ready' && near(hostCam.duration, 6.2, 0.6), hostCam?.duration);
    ok('host camera gets a pending extracted-audio track', by(`take-${host}-camera-audio`)?.status === 'processing');
    ok('host screen track is a screen video, ~2s', hostScr?.sourceType === 'screen' && near(hostScr?.duration ?? 0, 2, 0.6), hostScr?.duration);
    ok('silent screen share gets NO extracted-audio track', !by(`take-${host}-screen-audio`));
    ok('guest camera landed on the same recording', !!guestCam && guestCam.participantId?.toString() === String(guest));
    ok('trackIds lists every track once', rec.trackIds.length === tracks.length && new Set(rec.trackIds.map(String)).size === tracks.length, { ids: rec.trackIds.length, tracks: tracks.length });
    const proj = await Project.findById(project._id);
    ok('project lists the recording exactly once', proj?.recordings.filter((r) => String(r) === String(rec._id)).length === 1);

    process.stdout.write('\n3. the stitched file in R2 is real media\n');
    const local = await R2FileManager.downloadFromR2(hostCam!.s3Key);
    const probe = JSON.parse(execSync(`ffprobe -v error -show_entries format=duration:stream=codec_type -of json "${local}"`).toString());
    ok('downloaded host camera is ~6.2s with video + audio', near(Number(probe.format.duration), 6.2, 0.6)
      && probe.streams.some((s: { codec_type: string }) => s.codec_type === 'video')
      && probe.streams.some((s: { codec_type: string }) => s.codec_type === 'audio'), probe);
    await R2FileManager.deleteTempFile(local);

    process.stdout.write('\n4. completing again is harmless\n');
    const again = await call(host, takeId, { streams: { camera: 2, screen: 1 } });
    await (await takeAssemblyQueue.getJob(String(again.body.jobId)))?.finished();
    ok('no duplicate tracks after a repeat', (await Track.countDocuments({ recordingId: rec._id })) === tracks.length);
    ok('still one Recording', (await Recording.countDocuments({ tempRecordingId: takeId })) === 1);

    process.stdout.write('\n5. the unique take index holds\n');
    const dup = await Recording.create({ projectId: project._id, tempRecordingId: takeId, name: 'dup', duration: 0 })
      .then(() => 'inserted', (e: { code?: number }) => e.code);
    ok('a second Recording for the same take is rejected (E11000)', dup === 11000, dup);

    process.stdout.write('\n6. one Recording, each participant\'s own status\n');
    const statusOf = async () => (await Recording.findById(rec._id).select('status'))?.status;
    const id = String(rec._id);
    await setTakePart(id, String(guest), 'error', 'stitch failed');
    ok('a guest failing does not hide the host\'s good tracks (still ready)', (await statusOf()) === 'ready');
    await setTakePart(id, String(host), 'assembling');
    ok('while anyone is still assembling the take is processing', (await statusOf()) === 'processing');
    await setTakePart(id, String(host), 'error', 'x');
    ok('only when every part failed is the take an error', (await statusOf()) === 'error');
    await setTakePart(id, String(host), 'ready');
    const statusRes = fakeRes();
    await getTakeStatus({ user: { userId: String(guest) }, params: { clientId: takeId } } as unknown as Request, statusRes.res);
    ok('status endpoint tells the guest their own part failed', statusRes.out.status === 200 && (statusRes.out.body as { status?: string }).status === 'error', statusRes.out);
    await setTakePart(id, String(guest), 'ready');

    process.stdout.write('\n7. a stream left half-saved by a crash is redone on retry, not skipped\n');
    const cam = await Track.findOne({ recordingId: rec._id, sourceId: `take-${host}-camera` });
    if (cam?.s3Key) r2Keys.push(cam.s3Key);
    // A crash after the video track was saved but before its audio track and the trackIds link:
    const camAudio = await Track.findOne({ recordingId: rec._id, sourceId: `take-${host}-camera-audio` });
    await Track.deleteOne({ _id: camAudio?._id });
    await Recording.updateOne({ _id: rec._id }, { $pull: { trackIds: { $in: [cam?._id, camAudio?._id] } }, $unset: { [`takeParts.${host}.streams.camera`]: 1 } });
    const redo = await call(host, takeId, { streams: { camera: 2, screen: 1 } });
    await (await takeAssemblyQueue.getJob(String(redo.body.jobId)))?.finished();
    const camTracks = await Track.find({ recordingId: rec._id, sourceId: { $in: [`take-${host}-camera`, `take-${host}-camera-audio`] } });
    ok('camera video and its audio track both exist again, once each', camTracks.length === 2, camTracks.map((t) => t.sourceId));
    const after = await Recording.findById(rec._id);
    const live = new Set((await Track.find({ recordingId: rec._id })).map((t) => String(t._id)));
    ok('trackIds holds no deleted track', (after?.trackIds ?? []).every((t) => live.has(String(t))) && after?.trackIds.length === live.size, { trackIds: after?.trackIds.length, live: live.size });
  } finally {
    const recIds = (await Recording.find({ tempRecordingId: { $in: [takeId, gapTakeId] } })).map((r) => r._id);
    const trackKeys = (await Track.find({ recordingId: { $in: recIds } })).map((t) => t.s3Key).filter((k) => k && !k.startsWith('pending'));
    await Promise.all([...r2Keys, ...trackKeys].map((k) => deleteObject(k)));
    for (const q of [audioExtractionQueue, waveformQueue]) {
      const waiting = await q.getJobs(['waiting', 'delayed', 'paused']);
      await Promise.all(waiting.filter((j) => recIds.some((id) => String(id) === String(j?.data?.recordingId))).map((j) => j.remove()));
    }
    await Track.deleteMany({ recordingId: { $in: recIds } });
    await Recording.deleteMany({ _id: { $in: recIds } });
    await MultipartUpload.deleteMany({ recordingClientId: { $in: [takeId, gapTakeId] } });
    await Project.deleteOne({ _id: project._id });
    await Session.deleteOne({ _id: session._id });
    fs.rmSync(work, { recursive: true, force: true });
    process.stdout.write(`\ncleanup: removed ${r2Keys.length + trackKeys.length} R2 objects and all e2e rows\n`);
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
