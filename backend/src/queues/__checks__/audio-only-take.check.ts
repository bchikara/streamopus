/**
 * End-to-end check for audio-only (podcast) mode on the server.
 *
 *   run:  npx tsx src/queues/__checks__/audio-only-take.check.ts
 *   needs: the dev API running on https://localhost:8000 with this code, the
 *          dev database (MONGODB_URI), Redis, ffmpeg and the R2 credentials in
 *          .env. It works inside the e2e test account (e2e-host@test.local)
 *          on a throwaway session, show and guest it creates, and deletes
 *          everything it wrote (Mongo and R2) at the end, pass or fail.
 *          CHECK_HOLD=<file> keeps the take until that file is removed, so
 *          it can be opened in the Library first.
 *
 * Covers: the recording-mode switch over HTTP (who may read and change it,
 * locked during a take), what the room is told over the socket (the switch,
 * a take starting, a late joiner's sync), and the real take path for an audio-only take
 * (take-complete handler -> assembly job -> R2 -> tracks -> waveform ->
 * library and download endpoints), including a client that wrongly sends a
 * camera or a silent screen. A normal take beside it must keep its picture.
 */
import dotenv from 'dotenv';
// The running API's database, named in the shell for this run: backend/.env's MONGODB_URI is the shared dev database.
const RUN_MONGO = process.env.MONGODB_URI ?? '';
dotenv.config();
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import type { Request, Response } from 'express';

// Never a default: https://localhost:8000 is the owner's dev API. Refused unless this run names its own.
const API = process.env.CHECK_API ?? '';
if (!API) {
  process.stdout.write('FAIL CHECK_API is not set. This check talks to a running API and never falls back to https://localhost:8000 (the shared dev server). Set CHECK_API=https://localhost:<your API port>.\n');
  process.exit(1);
}
if (!RUN_MONGO) {
  process.stdout.write('FAIL MONGODB_URI is not set in the environment. This check writes to the running API\'s database and never takes the one in backend/.env (the shared dev database). Set MONGODB_URI to your stack\'s.\n');
  process.exit(1);
}
const HOST_EMAIL = 'e2e-host@test.local';

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  PASS ${name}\n`); }
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const near = (a: number, b: number, tol = 0.6) => Math.abs(a - b) <= tol;
const sh = (cmd: string) => execSync(cmd, { shell: '/bin/sh' }).toString();

function fakeRes() {
  const out: { status: number; body: Record<string, unknown> } = { status: 200, body: {} };
  const res = {
    status(code: number) { out.status = code; return res; },
    json(body: Record<string, unknown>) { out.body = body; return res; },
  };
  return { res: res as unknown as Response, out };
}

/** Sine tone as Opus in WebM (what Chrome's mic recorder writes), optionally with a picture. */
function webm(dir: string, name: string, secs: number, opts: { video?: boolean; audio?: boolean }): string {
  const out = path.join(dir, name);
  const v = opts.video ? `-f lavfi -i testsrc=size=320x180:rate=30:duration=${secs}` : '';
  const a = opts.audio ? `-f lavfi -i sine=frequency=440:duration=${secs}` : '';
  const vc = opts.video ? '-c:v libvpx -b:v 200k -deadline realtime -cpu-used 8' : '';
  const ac = opts.audio ? '-c:a libopus -b:a 96k' : '';
  sh(`ffmpeg -hide_banner -loglevel error -y ${v} ${a} ${vc} ${ac} -f webm "${out}"`);
  return out;
}

function wav(dir: string, name: string, secs: number): string {
  const out = path.join(dir, name);
  sh(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i sine=frequency=440:sample_rate=48000:duration=${secs} -c:a pcm_s16le "${out}"`);
  return out;
}

function streamsOf(file: string): { kinds: string[]; codecs: string[]; duration: number } {
  const p = JSON.parse(sh(`ffprobe -v error -show_entries format=duration:stream=codec_type,codec_name -of json "${file}"`)) as {
    format: { duration?: string }; streams: Array<{ codec_type: string; codec_name: string }>;
  };
  return { kinds: p.streams.map((s) => s.codec_type), codecs: p.streams.map((s) => s.codec_name), duration: Number(p.format.duration) };
}

async function http(method: string, url: string, token?: string, body?: unknown) {
  const res = await fetch(`${API}${url}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* a file, not JSON */ }
  return { status: res.status, json, headers: res.headers, bytes: text.length };
}

function socketFor(token: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const s = connect(API, { auth: { token }, transports: ['websocket'], rejectUnauthorized: false, reconnection: false });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

/** The next `event` on this socket, or null after `ms`. */
function next<T>(s: ClientSocket, event: string, ms = 8000): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    s.once(event, (data: T) => { clearTimeout(timer); resolve(data); });
  });
}

async function until<T>(what: () => Promise<T | null | undefined | false>, ms = 90_000): Promise<T | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await what();
    if (got) return got;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}

async function main() {
  await mongoose.connect(RUN_MONGO);
  const { default: User } = await import('../../models/User');
  const { default: Session } = await import('../../models/Session');
  const { MultipartUpload } = await import('../../models/MultipartUpload');
  const { Recording, Project } = await import('../../models/Project');
  const { Track } = await import('../../models/Track');
  const { default: Participant } = await import('../../models/Participant');
  const { R2FileManager, deleteObject } = await import('../../services/r2Service');
  const { takeAssemblyQueue } = await import('../takeAssemblyQueue');
  const { completeTake } = await import('../../controllers/takeController');
  const { rememberAudioOnlyTake } = await import('../../services/recordingMode');
  const { stampTakeStart } = await import('../../services/takeSelection');

  const hostUser = await User.findOne({ email: HOST_EMAIL });
  if (!hostUser) throw new Error(`The e2e account ${HOST_EMAIL} does not exist in this database`);
  const host = hostUser._id as mongoose.Types.ObjectId;
  const stamp = Date.now();
  const guestUser = await User.create({ name: 'Audio Check Guest', email: `audio-check-guest-${stamp}@test.local`, password: `Chk-${stamp}-pass` });
  const strangerUser = await User.create({ name: 'Audio Check Stranger', email: `audio-check-stranger-${stamp}@test.local`, password: `Chk-${stamp}-pass` });
  const guest = guestUser._id as mongoose.Types.ObjectId;
  const tokenFor = (u: { _id: unknown; email: string; tokenVersion?: number }) =>
    jwt.sign({ userId: String(u._id), email: u.email, tv: u.tokenVersion ?? 0 }, process.env.JWT_SECRET as string, { expiresIn: '30m' });
  const hostToken = tokenFor(hostUser);
  const guestToken = tokenFor(guestUser);
  const strangerToken = tokenFor(strangerUser);

  const project = await Project.create({ userId: host, name: `audio-only check ${stamp}` });
  const session = await Session.create({
    userId: host, projectId: project._id, name: `Audio-only check ${stamp}`, date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC',
    crew: [{ userId: guest, name: 'Audio Check Guest', role: 'guest', joinedAt: new Date() }],
  });
  const sid = String(session._id);
  const takeId = `rec-${stamp}-audio-check`;
  const videoTakeId = `rec-${stamp}-video-check`;
  const r2Keys: string[] = [];
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-only-check-'));
  const sockets: ClientSocket[] = [];

  async function segment(userId: mongoose.Types.ObjectId, clientId: string, streamType: string, index: number, file: string, startMs: number, mimeType: string) {
    const { key } = await R2FileManager.uploadToR2(file, mimeType.startsWith('video') ? 'video' : 'audio');
    r2Keys.push(key);
    await MultipartUpload.create({
      userId, projectId: project._id, sessionId: session._id, recordingClientId: clientId, streamType, segmentIndex: index, segmentStartMs: startMs,
      uploadId: `chk-${clientId}-${userId}-${streamType}-${index}`, key, bucket: 'chk', fileName: path.basename(file),
      fileSize: fs.statSync(file).size, fileType: mimeType.startsWith('video') ? 'video' : 'audio', mimeType, totalParts: 1, status: 'completed',
    });
  }
  const call = async (userId: mongoose.Types.ObjectId, clientId: string, body: Record<string, unknown>) => {
    const { res, out } = fakeRes();
    await completeTake({ user: { userId: String(userId) }, params: { clientId }, body } as unknown as Request, res);
    return out;
  };

  try {
    process.stdout.write('\n1. the Audio only switch over HTTP\n');
    const url = `/api/sessions/${sid}/recording-mode`;
    ok('signed out: 401', (await http('GET', url)).status === 401);
    const first = await http('GET', url, hostToken);
    ok('host reads it; off by default', first.status === 200 && first.json.audioOnly === false, first.json);
    ok('a guest on the session can read it', (await http('GET', url, guestToken)).status === 200);
    ok('someone not on the session cannot (404)', (await http('GET', url, strangerToken)).status === 404);
    ok('a guest cannot change it (403)', (await http('PUT', url, guestToken, { audioOnly: true })).status === 403);
    ok('a stranger cannot change it (403)', (await http('PUT', url, strangerToken, { audioOnly: true })).status === 403);
    ok('a non-boolean is a 400', (await http('PUT', url, hostToken, { audioOnly: 'yes' })).status === 400);
    const on = await http('PUT', url, hostToken, { audioOnly: true });
    ok('host turns it on', on.status === 200 && on.json.audioOnly === true, on.json);
    ok('it is saved on the session', (await Session.findById(sid).select('audioOnly'))?.audioOnly === true);
    ok('the guest now reads it as on', (await http('GET', url, guestToken)).json.audioOnly === true);
    await Session.updateOne({ _id: sid }, { $set: { recordingActive: true } });
    const locked = await http('PUT', url, hostToken, { audioOnly: false });
    ok('locked while a take is running (409), still on', locked.status === 409 && (await Session.findById(sid).select('audioOnly'))?.audioOnly === true, locked.json);
    await Session.updateOne({ _id: sid }, { $set: { recordingActive: false } });
    const crewView = await http('GET', `/api/sessions/${sid}`, guestToken);
    const seen = (crewView.json.session ?? {}) as Record<string, unknown>;
    ok('the green room payload tells a guest it is audio only', seen.audioOnly === true && !('audioOnlyTakeIds' in seen), Object.keys(seen));

    process.stdout.write('\n1b. what the room hears over the socket\n');
    type Mode = { sessionId: string; audioOnly?: boolean; recordingId?: string | null; changed?: boolean };
    const hostSock = await socketFor(hostToken);
    const guestSock = await socketFor(guestToken);
    sockets.push(hostSock, guestSock);
    const joined = [next(hostSock, 'stage-state'), next(guestSock, 'stage-state')];
    hostSock.emit('join-studio', { studioId: sid, userName: 'E2E Test Host', isCameraOn: false, isMicOn: true });
    guestSock.emit('join-studio', { studioId: sid, userName: 'Audio Check Guest', isCameraOn: false, isMicOn: true });
    await Promise.all(joined);
    const flipped = next<Mode>(guestSock, 'recording-mode');
    await http('PUT', url, hostToken, { audioOnly: false });
    ok('the guest is told when the host turns it off', (await flipped)?.audioOnly === false);
    const flippedBack = next<Mode>(guestSock, 'recording-mode');
    await http('PUT', url, hostToken, { audioOnly: true });
    const back = await flippedBack;
    ok('and when it is turned back on, as a real change', back?.audioOnly === true && back.changed === true, back);
    const same = next<Mode>(guestSock, 'recording-mode');
    await http('PUT', url, hostToken, { audioOnly: true });
    ok('turning on what is already on says nothing changed', (await same)?.changed === false);
    const started = next<Mode>(guestSock, 'recording-started');
    // The server makes the take id and answers it in the acknowledgement (services/takeSelection.ts newTakeId).
    const ack = await new Promise<{ ok?: boolean; recordingId?: string }>((resolve) => {
      hostSock.emit('start-recording', { sessionId: sid, recordingId: `rec-${stamp}-ignored`, recommendedQuality: { videoQuality: '1080p', audioQuality: 'high' } }, resolve);
    });
    const liveTake = String(ack?.recordingId ?? '');
    const startedMsg = await started;
    ok('the server makes the take id, whatever the caller sends', ack?.ok === true && liveTake.startsWith('take-') && liveTake !== `rec-${stamp}-ignored`, ack);
    ok('a take starting tells the guest it is audio only', startedMsg?.audioOnly === true && startedMsg.recordingId === liveTake, startedMsg);
    ok('the take is remembered as audio only on the session', !!(await Session.exists({ _id: sid, audioOnlyTakeIds: liveTake })));
    const synced = next<Mode>(guestSock, 'recording-state-sync');
    guestSock.emit('query-recording-state', { sessionId: sid });
    ok('someone joining mid-take is told too', (await synced)?.audioOnly === true);
    ok('the switch stays locked for the real running take (409)', (await http('PUT', url, hostToken, { audioOnly: false })).status === 409);
    const stopped = next<Mode>(guestSock, 'recording-stopped');
    hostSock.emit('stop-recording', { sessionId: sid, recordingId: liveTake });
    ok('the take stops', !!(await stopped));
    ok('no finished-show recording was started for it', !(await Session.findById(sid).select('programRecording'))?.programRecording?.egressId);
    sockets.forEach((s) => s.disconnect());

    process.stdout.write('\n2. an audio-only take: host mic 3s + 2s (1.2s dropout), host lossless WAV 5s,\n   a guest whose client wrongly sent camera video, and a silent screen share\n');
    // Both takes started the way the server starts one (services/takeSelection.ts stampTakeStart): stamped and bound.
    for (const t of [takeId, videoTakeId]) await stampTakeStart({ sessionId: sid, projectId: project._id, takeId: t, startedAt: new Date() });
    await rememberAudioOnlyTake(sid, takeId);
    await segment(host, takeId, 'audio', 0, webm(work, 'h-a0.webm', 3, { audio: true }), 0, 'audio/webm');
    await segment(host, takeId, 'audio', 1, webm(work, 'h-a1.webm', 2, { audio: true }), 4200, 'audio/webm');
    await segment(host, takeId, 'wav', 0, wav(work, 'h.wav', 5), 0, 'audio/wav');
    await segment(host, takeId, 'screen', 0, webm(work, 'h-scr.webm', 2, { video: true }), 0, 'video/webm');
    await segment(guest, takeId, 'camera', 0, webm(work, 'g-cam.webm', 4, { video: true, audio: true }), 0, 'video/webm');
    // A normal take in the same session, started while the switch was off: it must keep its picture.
    await segment(host, videoTakeId, 'camera', 0, webm(work, 'v-cam.webm', 2, { video: true, audio: true }), 0, 'video/webm');

    const hostCall = await call(host, takeId, { streams: { audio: 2, wav: 1, screen: 1 }, name: 'Audio check take' });
    const guestCall = await call(guest, takeId, { streams: { camera: 1 }, name: 'Audio check take' });
    const videoCall = await call(host, videoTakeId, { streams: { camera: 1 }, name: 'Video check take' });
    ok('all three completes accepted (202)', [hostCall, guestCall, videoCall].every((c) => c.status === 202), { hostCall, guestCall, videoCall });

    const rec = await until(async () => {
      const r = await Recording.findOne({ tempRecordingId: takeId });
      const parts = Object.values((r as unknown as { takeParts?: Record<string, { status: string }> })?.takeParts ?? {});
      return r && parts.length === 2 && parts.every((p) => p.status === 'ready' || p.status === 'error') ? r : null;
    });
    ok('the take assembled for both people', !!rec && rec.status === 'ready', rec?.status);
    if (!rec) throw new Error('assembly did not finish');
    ok('the Recording is marked audio only', rec.audioOnly === true);
    ok('its length is the host mic with the dropout kept (~6.2s)', near(rec.duration, 6.2, 1), rec.duration);

    const tracks = await Track.find({ recordingId: rec._id });
    const by = (id: string) => tracks.find((t) => t.sourceId === id);
    ok('no video track anywhere in the take', tracks.every((t) => t.type === 'audio'), tracks.map((t) => `${t.sourceId}:${t.type}`));
    ok('no track is waiting on audio extraction', tracks.every((t) => t.status === 'ready'), tracks.map((t) => `${t.sourceId}:${t.status}`));
    const hostMic = by(`take-${host}-audio`);
    const hostWav = by(`take-${host}-wav`);
    const guestMic = by(`take-${guest}-camera`);
    ok('host mic: audio, ~6.2s, labelled mic', !!hostMic && hostMic.sourceType === 'mic' && near(hostMic.duration, 6.2), hostMic?.duration);
    ok('host WAV: audio/wav, pcm, ~5s', !!hostWav && hostWav.format === 'audio/wav' && hostWav.codec === 'pcm' && near(hostWav.duration, 5), hostWav?.format);
    ok('guest: the camera upload became a mic audio track', !!guestMic && guestMic.type === 'audio' && guestMic.sourceType === 'mic' && near(guestMic.duration, 4), guestMic && { type: guestMic.type, source: guestMic.sourceType });
    ok('the silent screen share left no track', !by(`take-${host}-screen`) && !by(`take-${host}-screen-audio`));
    ok('codec labels are real (opus / aac / pcm, never "mp3")', tracks.every((t) => ['opus', 'aac', 'pcm'].includes(t.codec)), tracks.map((t) => t.codec));

    process.stdout.write('\n3. the files in storage\n');
    for (const [label, t, secs] of [['host mic', hostMic, 6.2], ['host WAV', hostWav, 5], ['guest (sent as camera)', guestMic, 4]] as const) {
      if (!t) { ok(`${label} exists`, false); continue; }
      const local = await R2FileManager.downloadFromR2(t.s3Key);
      const probe = streamsOf(local);
      ok(`${label}: audio stream only (${probe.codecs.join(',')}), ~${secs}s`, probe.kinds.length > 0 && probe.kinds.every((k) => k === 'audio') && near(probe.duration, secs), probe);
      await R2FileManager.deleteTempFile(local);
    }

    process.stdout.write('\n4. the normal take beside it keeps its picture\n');
    const videoRec = await until(async () => { const r = await Recording.findOne({ tempRecordingId: videoTakeId }); return r?.status === 'ready' ? r : null; });
    const videoTracks = videoRec ? await Track.find({ recordingId: videoRec._id }) : [];
    ok('video take: not marked audio only, has a video track', !!videoRec && !videoRec.audioOnly && videoTracks.some((t) => t.type === 'video'), videoTracks.map((t) => t.type));

    process.stdout.write('\n5. waveform, library and download\n');
    const drawn = await until(async () => ((await Track.findById(hostMic?._id).select('waveformData'))?.waveformData?.length ?? 0) > 0);
    ok('the waveform job drew the host mic (no video needed)', !!drawn);
    const list = await http('GET', '/api/library', hostToken);
    const items = (list.json.items ?? []) as Array<{ key: string; takes: Array<{ id: string; audioOnly: boolean; thumbnail: boolean }> }>;
    const mine = items.find((i) => i.key === sid);
    ok('library list: the audio take says audioOnly, no thumbnail', mine?.takes.find((t) => t.id === String(rec._id))?.audioOnly === true && mine?.takes.find((t) => t.id === String(rec._id))?.thumbnail === false, mine?.takes);
    ok('library list: the video take does not', mine?.takes.find((t) => t.id === String(videoRec?._id))?.audioOnly === false);
    const detail = await http('GET', `/api/library/${sid}`, hostToken);
    const take = ((detail.json.item as { takes?: Array<{ id: string; audioOnly: boolean; tracks: Array<{ id: string; format: string; peaks?: number[]; source: string }> }> })?.takes ?? []).find((t) => t.id === String(rec._id));
    const micRow = take?.tracks.find((t) => t.id === String(hostMic?._id));
    ok('library detail: audioOnly, every track has its format', take?.audioOnly === true && !!take?.tracks.every((t) => t.format.startsWith('audio/')), take?.tracks.map((t) => t.format));
    ok('library detail: the mic has peaks between 0 and 1', !!micRow?.peaks?.length && micRow.peaks.length <= 160 && micRow.peaks.every((v) => v >= 0 && v <= 1), micRow?.peaks?.length);
    const play = await http('GET', `/api/stream/track/${guestMic?._id}`, hostToken);
    ok('playing a mic file: 200, served as what it is (audio/webm, not audio/mpeg)', play.status === 200 && guestMic?.format === 'audio/webm' && play.headers.get('content-type') === 'audio/webm', play.headers.get('content-type'));
    const dl = await http('GET', `/api/stream/track/${hostWav?._id}?download=${encodeURIComponent('E2E Test Host - Take 1 - Microphone')}`, hostToken);
    ok('downloading the WAV: named, with .wav', dl.headers.get('content-disposition') === 'attachment; filename="E2E Test Host - Take 1 - Microphone.wav"', dl.headers.get('content-disposition'));
    ok('a stranger cannot fetch the file', (await http('GET', `/api/stream/track/${hostMic?._id}`, strangerToken)).status === 403);

    process.stdout.write('\n6. completing again is harmless\n');
    const again = await call(guest, takeId, { streams: { camera: 1 } });
    await until(async () => !(await takeAssemblyQueue.getJob(String(again.body.jobId))));
    ok('no duplicate tracks, still no video', (await Track.countDocuments({ recordingId: rec._id })) === tracks.length && (await Track.countDocuments({ recordingId: rec._id, type: 'video' })) === 0);
    // CHECK_HOLD=<file>: keep the take until that file is removed (10 min at most), to look at it in the Library by hand.
    const hold = process.env.CHECK_HOLD;
    if (hold) {
      fs.writeFileSync(hold, JSON.stringify({ sessionId: sid, recordingId: String(rec._id), hostToken }));
      process.stdout.write(`\nholding: Library key ${sid}; remove ${hold} to finish\n`);
      await until(async () => !fs.existsSync(hold), 10 * 60_000);
    }
  } finally {
    // Everything in the throwaway session, including a take someone recorded in it by hand during CHECK_HOLD.
    const recs = await Recording.find({ sessionId: session._id });
    const uploadKeys = (await MultipartUpload.find({ sessionId: session._id }).select('key')).map((u) => u.key);
    const recIds = recs.map((r) => r._id);
    // Let the cascade (audio extraction, waveform) settle so nothing is written after the cleanup.
    await until(async () => (await Track.countDocuments({ recordingId: { $in: recIds }, status: 'processing' })) === 0, 60_000);
    const trackKeys = (await Track.find({ recordingId: { $in: recIds } })).map((t) => t.s3Key).filter((k) => k && !k.startsWith('pending'));
    const thumbs = recs.map((r) => r.thumbnail).filter((k): k is string => Boolean(k));
    await Promise.all(Array.from(new Set([...r2Keys, ...uploadKeys, ...trackKeys, ...thumbs])).map((k) => deleteObject(k)));
    await Track.deleteMany({ recordingId: { $in: recIds } });
    await Recording.deleteMany({ _id: { $in: recIds } });
    await MultipartUpload.deleteMany({ sessionId: session._id });
    sockets.forEach((s) => s.disconnect());
    await Participant.deleteMany({ sessionId: session._id });
    await Session.deleteOne({ _id: session._id });
    await Project.deleteOne({ _id: project._id });
    await User.deleteMany({ _id: { $in: [guestUser._id, strangerUser._id] } });
    fs.rmSync(work, { recursive: true, force: true });
    await takeAssemblyQueue.close();
    await mongoose.disconnect();
  }

  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  process.stderr.write(`check crashed: ${(err as Error).stack ?? err}\n`);
  process.exit(1);
});
