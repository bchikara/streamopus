/**
 * Audio enhance through the real store (../store.ts) and HTTP handlers (controllers/audioEnhanceController.ts).
 *
 *   run:  npx tsx src/services/audioEnhance/__checks__/enhance-store.check.ts
 *   needs: local mongod on :27017 (a database of its own, utils/__checks__/checkDb), ffmpeg, and the R2
 *          credentials in .env. Every row and R2 object it writes is removed at the end.
 *
 * A two-person take (a loud host mic, a quiet noisy guest in WebM) is put in R2 and on
 * a Recording. Asking twice queues one job; the worker (run inline) makes the rendition,
 * stores master + previews, and the summary reports the target loudness and the speakers
 * levelled; the preview streams through the handler; a stranger gets 404; deleting the
 * recording removes the files; the original track files are untouched.
 */
import dotenv from 'dotenv';
dotenv.config();
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import type { Request, Response } from 'express';

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  PASS ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const DUR = 12;
const VOICE = (f: number, amp: number, on: string) => `(sin(2*PI*${f}*t+3*sin(2*PI*5*t))+0.6*sin(2*PI*${f * 2}*t)+0.3*sin(2*PI*${f * 4}*t))*${amp}*(0.55+0.45*sin(2*PI*4*t))*${on}`;

function makeFiles(dir: string): { host: string; guest: string } {
  const host = path.join(dir, 'host.m4a');
  const guest = path.join(dir, 'guest.webm');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${VOICE(120, 0.12, 'lt(mod(t,4),1.5)')}':s=48000:d=${DUR}`, '-c:a', 'aac', '-b:a', '128k', host]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${VOICE(210, 0.025, 'gte(mod(t,4),2)*lt(mod(t,4),3.5)')}':s=48000:d=${DUR}`,
    '-f', 'lavfi', '-i', `anoisesrc=color=pink:amplitude=0.006:seed=3:r=48000:d=${DUR}`, '-filter_complex', '[0][1]amix=inputs=2:normalize=0', '-c:a', 'libopus', '-b:a', '96k', guest]);
  return { host, guest };
}

function fakeRes() {
  const out: { status: number; body: Record<string, unknown>; headers: Record<string, unknown>; bytes: number } = { status: 200, body: {}, headers: {}, bytes: 0 };
  const res = {
    headersSent: false,
    status(code: number) { out.status = code; return res; },
    json(body: Record<string, unknown>) { out.body = body; return res; },
    redirect(code: number, url: string) { out.status = code; out.headers.location = url; return res; },
    writeHead(code: number, headers: Record<string, unknown>) { out.status = code; out.headers = headers; res.headersSent = true; return res; },
    setHeader(k: string, v: unknown) { out.headers[k] = v; },
    write(chunk: Buffer) { out.bytes += chunk.length; return true; },
    end(chunk?: Buffer) { if (chunk) out.bytes += chunk.length; return res; },
    on() { return res; }, once() { return res; }, emit() { return true; }, removeListener() { return res; },
  };
  return { res: res as unknown as Response, out };
}

async function run(): Promise<void> {
  await openCheckDb('enhance-store');
  const { Project, Recording } = await import('../../../models/Project');
  const { Track } = await import('../../../models/Track');
  const { AudioEnhance } = await import('../../../models/AudioEnhance');
  const { storedSize, uploadFile } = await import('../../export/storage');
  const { requestEnhance, makeEnhanced, enhanceSummary } = await import('../store');
  const { getEnhanceAudio, getEnhancedFile } = await import('../../../controllers/audioEnhanceController');
  const { purgeRecordingData } = await import('../../recordingPurge');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enhance-store-'));
  const owner = new mongoose.Types.ObjectId();
  const stranger = new mongoose.Types.ObjectId();
  const tag = `check-${Date.now()}`;
  const project = await Project.create({ name: `Enhance check ${tag}`, userId: owner });
  const recording = await Recording.create({ projectId: project._id, name: 'Enhance check take', duration: DUR, audioOnly: true });
  const keys = { host: `uploads/checks/${tag}/host.m4a`, guest: `uploads/checks/${tag}/guest.webm` };
  const written: string[] = [];
  try {
    const files = makeFiles(dir);
    await uploadFile(keys.host, files.host, 'audio/mp4');
    await uploadFile(keys.guest, files.guest, 'audio/webm');
    written.push(keys.host, keys.guest);
    const track = (person: mongoose.Types.ObjectId, key: string, format: string, name: string) => Track.create({
      recordingId: recording._id, participantId: person, sourceId: 'mic-1', sourceType: 'mic', sourceName: name, type: 'audio', status: 'ready',
      s3Key: key, s3Bucket: 'check', url: key, size: 1, codec: 'opus', bitrate: 96000, duration: DUR, format,
    });
    await track(owner, keys.host, 'audio/mp4', 'Host mic');
    await track(new mongoose.Types.ObjectId(), keys.guest, 'audio/webm', 'Guest mic');
    const owned = await Recording.findById(recording._id).select('projectId sessionId name duration audioOnly transcriptId participants prep.state prep.editable still').lean();
    if (!owned) throw new Error('no recording');

    let queued = 0;
    const first = await requestEnhance(owned as never, String(owner), 'podcast', async () => { queued++; });
    const again = await requestEnhance(owned as never, String(owner), 'podcast', async () => { queued++; });
    ok('two voices found', first.voices === 2, first.voices);
    ok('asking twice queues one job', queued === 1 && again.renditions.find((r) => r.target === 'podcast')?.status === 'queued', { queued });

    const started = Date.now();
    const made = await makeEnhanced(String(recording._id), 'podcast');
    const secs = (Date.now() - started) / 1000;
    ok('the worker makes it', made === true);
    const sum = await enhanceSummary(owned as never);
    const pod = sum.renditions.find((r) => r.target === 'podcast');
    ok('ready, current, at -16 LUFS', pod?.status === 'ready' && !pod.stale && Math.abs((pod.measured?.after.lufs ?? 0) + 16) <= 0.5, pod);
    ok('speakers levelled', (pod?.measured?.spreadBefore ?? 0) > 10 && (pod?.measured?.spreadAfter ?? 99) <= 1.5, pod?.measured);
    ok('video target untouched', sum.renditions.find((r) => r.target === 'video')?.status === 'none');
    const row = await AudioEnhance.findOne({ recordingId: recording._id, target: 'podcast' }).lean();
    const stored = [row?.masterKey, row?.afterKey, row?.beforeKey].filter((k): k is string => Boolean(k));
    written.push(...stored);
    const sizes = await Promise.all(stored.map(storedSize));
    ok('master and both previews are in storage', stored.length === 3 && sizes.every((s) => (s ?? 0) > 1000), sizes);
    process.stdout.write(`  took ${secs.toFixed(1)} s for ${DUR} s of two voices; master ${pod?.measured?.after.lufs} LUFS, ${pod?.measured?.after.truePeak} dBTP; speakers ${pod?.measured?.spreadBefore} -> ${pod?.measured?.spreadAfter} dB apart\n`);

    const asOwner = { params: { id: String(recording._id) }, user: { userId: String(owner) }, headers: {}, query: {} } as unknown as Request;
    const g = fakeRes();
    await getEnhanceAudio(asOwner, g.res);
    ok('GET answers the summary', g.out.status === 200 && g.out.body.voices === 2);
    const s = fakeRes();
    await getEnhanceAudio({ ...asOwner, user: { userId: String(stranger) } } as unknown as Request, s.res);
    ok('a stranger gets 404', s.out.status === 404);
    const d = fakeRes();
    await getEnhancedFile({ ...asOwner, params: { id: String(recording._id), target: 'podcast', file: 'download' } } as unknown as Request, d.res);
    ok('download redirects to a signed link of the FLAC with its name', d.out.status === 302 && /enhanced/.test(decodeURIComponent(String(d.out.headers.location))), d.out.status);
    const nf = fakeRes();
    await getEnhancedFile({ ...asOwner, params: { id: String(recording._id), target: 'video', file: 'after' } } as unknown as Request, nf.res);
    ok('a target not made yet is 404', nf.out.status === 404);

    const hostTrack = await Track.findOne({ recordingId: recording._id, s3Key: keys.host }).lean();
    ok('the original tracks still point at the originals', hostTrack?.s3Key === keys.host && (await storedSize(keys.host)) === fs.statSync(files.host).size);

    await purgeRecordingData({ _id: recording._id });
    const left = await Promise.all(stored.map(storedSize));
    ok('deleting the recording removes the enhanced files and rows', left.every((x) => x === null) && (await AudioEnhance.countDocuments({ recordingId: recording._id })) === 0, left);
  } finally {
    const { deleteObject } = await import('../../r2Service');
    for (const k of written) await deleteObject(k).catch(() => undefined);
    await Track.deleteMany({ recordingId: recording._id });
    await AudioEnhance.deleteMany({ recordingId: recording._id });
    await Recording.deleteOne({ _id: recording._id });
    await Project.deleteOne({ _id: project._id });
    fs.rmSync(dir, { recursive: true, force: true });
    await closeCheckDb();
  }
}

run()
  .catch((e: unknown) => { fail++; process.stdout.write(`  FAIL threw: ${(e as Error).stack}\n`); })
  .finally(() => {
    process.stdout.write(`${pass} passed, ${fail} failed\n`);
    process.exit(fail ? 1 : 0);
  });
