/**
 * AI avatars against a real local Mongo and a real Bull queue, with Tavus
 * answered by a fake HTTP server in-process (global fetch replaced; the real
 * adapter runs) and fake storage (no R2):
 *   - consent is required before anything goes to the provider, and is stored
 *     (who signed, when, which take, track and file, the exact statement);
 *   - only the account owner's own likeness: a guest's track in the owner's
 *     show, or a take in someone else's show, is refused;
 *   - training is polled to ready;
 *   - the plan gate (USAGE_ENFORCE on): Free refused, Pro allowed, Pro past
 *     its minutes refused;
 *   - idempotent: the same requestKey twice is one row and one job; the queue
 *     holds one job per video; two turns at once ask the provider once and
 *     store the result once;
 *   - a finished video is labelled, stored as a take, billed at its real
 *     length, and the provider's copy deleted;
 *   - deletion cascades: deleting an avatar the provider refuses to delete
 *     keeps the row (502); account deletion with a refusing provider deletes
 *     nothing, and with it working removes the model at the provider (hard),
 *     every avatar and video row, and the account.
 *
 *   run:   npx tsx src/services/aiAvatar/__checks__/ai-avatar-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server, default localhost:27017) and a
 *          database of its own per run (utils/__checks__/checkDb.ts, dropped
 *          at the end) and starts its own throwaway redis-server on a free
 *          port (REDIS_HOST/PORT overridden). Never the shared Redis.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import fs from 'node:fs/promises';
import net from 'node:net';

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

process.env.MONGODB_URI = checkDbUri('ai-avatar');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.AVATAR_PROVIDER = 'tavus';
process.env.TAVUS_API_KEY = 'check-tavus-key';
process.env.USAGE_ENFORCE = 'true';
process.env.EMAIL_MODE = 'outbox';
process.env.TTS_PROVIDER = 'local-dev';
// Presigned links are computed locally; these never reach a real bucket.
process.env.R2_ENDPOINT = 'https://r2.invalid';
process.env.R2_ACCESS_KEY_ID = 'check';
process.env.R2_SECRET_ACCESS_KEY = 'check';

import mongoose from 'mongoose';

/** The fake Tavus: replicas and videos in memory, every call recorded. */
interface Call { method: string; url: string; body?: Record<string, unknown> }
const calls: Call[] = [];
const tavus = { replicaPolls: 0, videoPolls: 0, refuseDeletes: false, nextVideo: 0 };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeTavus(url: string, init?: RequestInit): Response {
  const method = init?.method ?? 'GET';
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : undefined;
  calls.push({ method, url, ...(body ? { body } : {}) });
  const path = url.replace('https://tavusapi.com/v2', '');
  if (url.startsWith('https://cdn.tavus.test/')) return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), { status: 200 });
  if (method === 'DELETE') return tavus.refuseDeletes ? reply({ message: 'try later' }, 500) : new Response(null, { status: 204 });
  if (path.startsWith('/replicas?')) return reply({ data: [{ replica_id: 'stock-1', replica_name: 'Anna' }] });
  if (path === '/replicas' && method === 'POST') return reply({ replica_id: 'rep-own-1', status: 'started' });
  if (path.startsWith('/replicas/')) return reply({ status: ++tavus.replicaPolls < 2 ? 'started' : 'completed', training_progress: '50/100' });
  if (path === '/videos' && method === 'POST') return reply({ video_id: `vid-${++tavus.nextVideo}`, status: 'queued' });
  if (path.startsWith('/videos/')) return reply(++tavus.videoPolls < 2 ? { status: 'generating', generation_progress: '40/100' } : { status: 'ready', download_url: 'https://cdn.tavus.test/out.mp4' });
  return reply({ message: 'unknown' }, 404);
}

type Id = mongoose.Types.ObjectId;
interface Ctx { owner: Id; guest: Id; other: Id; showId: Id; otherShowId: Id; recId: Id; ownTrack: Id; guestTrack: Id }

async function seed(): Promise<Ctx> {
  const { default: User } = await import('../../../models/User');
  const { Project, Recording } = await import('../../../models/Project');
  const { Track } = await import('../../../models/Track');
  const { personalWorkspace } = await import('../../workspaceAccess');
  const { AiAvatar } = await import('../../../models/AiAvatar');
  // The one-in-training index must exist before the racing creates below (the server builds it at start).
  await AiAvatar.init();
  const mk =(name: string, tag: string) => User.create({ name, email: `${tag}.avatar.${process.pid}@example.test`, provider: 'local', emailVerified: true, plan: 'free', trialEndsAt: new Date(0) }); // read-only: no avatar minutes (no free plan since 2026-12-19)
  const [o, g, x] = await Promise.all([mk('Sam Owner', 'owner'), mk('Gus Guest', 'guest'), mk('Oli Other', 'other')]);
  const ws = await personalWorkspace(String(o._id));
  const wsOther = await personalWorkspace(String(x._id));
  const show = await Project.create({ userId: o._id, workspaceId: ws._id, name: 'My show' });
  const otherShow = await Project.create({ userId: x._id, workspaceId: wsOther._id, name: 'Their show' });
  const rec = await Recording.create({ projectId: show._id, name: 'Me talking', duration: 60, status: 'ready' });
  const t = (participantId: Id, key: string) => ({ recordingId: rec._id, participantId, type: 'video', sourceType: 'camera', s3Key: key, duration: 60, status: 'ready', createdAt: new Date() });
  const [own, guest] = await Promise.all([Track.collection.insertOne(t(o._id as Id, 'uploads/check/own.mp4')), Track.collection.insertOne(t(g._id as Id, 'uploads/check/guest.mp4'))]);
  return { owner: o._id as Id, guest: g._id as Id, other: x._id as Id, showId: show._id as Id, otherShowId: otherShow._id as Id, recId: rec._id as Id, ownTrack: own.insertedId as Id, guestTrack: guest.insertedId as Id };
}

/** Training costs at the provider: refused on a plan without avatar minutes, before anything is sent. */
async function avatarPlanGate(c: Ctx): Promise<void> {
  const { createOwnAvatar } = await import('../avatars');
  const { AiAvatar } = await import('../../../models/AiAvatar');
  const { default: User } = await import('../../../models/User');
  const { CONSENT_VERSION } = await import('../../../utils/avatarRules');
  const before = calls.length;
  const free = await createOwnAvatar(String(c.owner), { recordingId: String(c.recId), consent: { agreed: true, version: CONSENT_VERSION, signedName: 'Sam Owner' } });
  check(!free.ok && free.status === 402 && free.code === 'plan-limit', 'Free plan: making an avatar refused 402', free);
  check(calls.length === before && await AiAvatar.countDocuments({}) === 0, 'nothing sent to the provider, nothing stored');
  // Paid plans from here on, so the likeness checks below are what refuses (not the plan).
  await User.updateMany({ _id: { $in: [c.owner, c.guest] } }, { $set: { plan: 'pro' } });
}

/** At most 1 training at once (also when asked twice at the same moment) and 3 own avatars; the create route is rate limited. */
async function capsAndRateLimit(c: Ctx): Promise<void> {
  const { createOwnAvatar } = await import('../avatars');
  const { AiAvatar } = await import('../../../models/AiAvatar');
  const { CONSENT_VERSION } = await import('../../../utils/avatarRules');
  const make = () => createOwnAvatar(String(c.owner), { recordingId: String(c.recId), consent: { agreed: true, version: CONSENT_VERSION, signedName: 'Sam Owner' } });
  const trains = () => calls.filter((x) => x.method === 'POST' && x.url.endsWith('/replicas')).length;
  const t0 = trains();
  const pair = await Promise.all([make(), make()]);
  check(pair.filter((r) => r.ok).length === 1 && pair.some((r) => !r.ok && r.code === 'avatar-training') && trains() === t0 + 1, 'two at once: one trains, the other is refused (one in training at a time)', pair.map((r) => (r.ok ? 'ok' : r.code)));
  await AiAvatar.updateMany({ userId: c.owner }, { $set: { status: 'ready' } });
  const third = await make();
  await AiAvatar.updateMany({ userId: c.owner }, { $set: { status: 'ready' } });
  const fourth = await make();
  check(third.ok && !fourth.ok && fourth.code === 'avatar-limit' && await AiAvatar.countDocuments({ userId: c.owner }) === 3 && trains() === t0 + 2, 'a 4th own avatar is refused, nothing sent for it');
  const keep = await AiAvatar.findOne({ userId: c.owner }).sort({ _id: 1 }).lean();
  await AiAvatar.deleteMany({ userId: c.owner, _id: { $ne: keep?._id } });

  const express = (await import('express')).default;
  const { avatarCreateLimiter } = await import('../../../middleware/rateLimit');
  // The limiter's Redis client connects on first use and lets requests through until then (passOnStoreError).
  // Counts go to Redis once it answers (before that, to this process): wait for it.
  const { rateLimitStoreReady } = await import('../../../middleware/rateLimitStore');
  await rateLimitStoreReady(10_000);
  const app = express();
  app.post('/make', (req, _res, next) => { (req as unknown as { user: { userId: string } }).user = { userId: String(c.owner) }; next(); }, avatarCreateLimiter, (_req, res) => { res.json({ success: true }); });
  const server = app.listen(0);
  const port = (server.address() as net.AddressInfo).port;
  const codes: number[] = [];
  for (let i = 0; i < 6; i++) codes.push((await fetch(`http://127.0.0.1:${port}/make`, { method: 'POST' })).status);
  server.close();
  check(codes.slice(0, 5).every((s) => s === 200) && codes[5] === 429, 'POST /api/ai-avatars: 5 an hour per person, the 6th is 429', codes);
}

async function consentAndLikeness(c: Ctx): Promise<string> {
  const { createOwnAvatar, trainTurn } = await import('../avatars');
  const { AiAvatar } = await import('../../../models/AiAvatar');
  const { CONSENT_VERSION } = await import('../../../utils/avatarRules');
  const owner = String(c.owner);
  const consent = { agreed: true, version: CONSENT_VERSION, signedName: 'Sam Owner' };
  const before = calls.length;
  const none = await createOwnAvatar(owner, { name: 'Me', recordingId: String(c.recId) });
  check(!none.ok && none.status === 400 && none.code === 'consent-required', 'no consent -> 400 consent-required', none);
  const unsigned = await createOwnAvatar(owner, { recordingId: String(c.recId), consent: { ...consent, signedName: '' } });
  check(!unsigned.ok && unsigned.code === 'consent-required', 'unsigned consent refused');
  check(calls.length === before && await AiAvatar.countDocuments({}) === 0, 'without consent nothing reaches the provider and nothing is stored');
  const guest = await createOwnAvatar(owner, { recordingId: String(c.recId), trackId: String(c.guestTrack), consent });
  check(!guest.ok && guest.status === 403 && guest.code === 'not-own-likeness', 'a guest\'s track in my own show is refused', guest);
  const theirs = await createOwnAvatar(String(c.guest), { recordingId: String(c.recId), consent });
  check(!theirs.ok && theirs.status === 404, 'a take in someone else\'s show is refused');
  const made = await createOwnAvatar(owner, { name: 'Me on camera', recordingId: String(c.recId), consent });
  check(made.ok && made.value.status === 'training', 'consented own clip -> training', made);
  const row = await AiAvatar.findOne({ userId: c.owner }).lean();
  check(row?.providerAvatarId === 'rep-own-1' && row.consent.signedName === 'Sam Owner' && row.consent.version === CONSENT_VERSION, 'consent stored with the signature and version');
  check(String(row?.consent.recordingId) === String(c.recId) && String(row?.consent.trackId) === String(c.ownTrack) && row?.consent.clipKey === 'uploads/check/own.mp4' && /Tavus/.test(row?.consent.text ?? ''), 'consent names the take, track, file and the exact statement');
  const train = calls.find((x) => x.method === 'POST' && x.url.endsWith('/replicas'));
  check(String(train?.body?.train_video_url ?? '').includes('own.mp4') && String(train?.body?.train_video_url).includes('X-Amz-Signature'), 'the provider gets a signed link to the own clip');
  check(await trainTurn(String(row?._id)) === 'again' && await trainTurn(String(row?._id)) === 'done', 'training polled until done');
  check((await AiAvatar.findById(row?._id).lean())?.status === 'ready', 'avatar ready');
  return String(row?._id);
}

async function planGate(c: Ctx, ownAvatarId: string): Promise<void> {
  const { requestVideo } = await import('../videos');
  const { default: User } = await import('../../../models/User');
  const { AvatarVideo } = await import('../../../models/AvatarVideo');
  let queued = 0;
  const enqueue = async () => { queued++; };
  const ask = (key: string, script = 'Hello there, this is me.') => requestVideo(String(c.owner), { requestKey: key, projectId: String(c.showId), avatar: { kind: 'own', id: ownAvatarId }, voice: { source: 'provider', id: 'avatar' }, script }, enqueue);
  const { AvatarUsage } = await import('../../../models/AvatarUsage');
  const { usageMonth } = await import('../usage');
  await User.updateOne({ _id: c.owner }, { $set: { plan: 'free' } });
  const free = await ask('free-1');
  check(!free.ok && free.status === 402 && free.code === 'plan-limit' && /not included/.test(free.message), 'Free plan refused 402', free);
  await User.updateOne({ _id: c.owner }, { $set: { plan: 'pro' } });
  const first = await ask('pro-1');
  const again = await ask('pro-1');
  check(first.ok && again.ok && first.value.id === again.value.id && queued === 1, 'same requestKey twice = one video, one job', { queued });
  check(await AvatarVideo.countDocuments({ userId: c.owner, requestKey: 'pro-1' }) === 1, 'one row for the key');
  const elsewhere = await requestVideo(String(c.owner), { requestKey: 'x-1', projectId: String(c.otherShowId), avatar: { kind: 'stock', id: 'stock-1' }, voice: { source: 'provider', id: 'avatar' }, script: 'Hi' }, enqueue);
  check(!elsewhere.ok && elsewhere.status === 404, 'someone else\'s show refused');
  const meter = await AvatarUsage.findOne({ userId: c.owner, month: usageMonth() }).lean();
  check(meter?.reserved === 0.1 && meter.used === 0, 'the accepted video reserved its minutes once (refused and repeated asks reserve nothing)', meter);
  await AvatarUsage.updateOne({ userId: c.owner, month: usageMonth() }, { $inc: { used: 19.5 } });
  const over = await ask('pro-2', Array(150).fill('word').join(' '));
  check(!over.ok && over.status === 402 && /min left/.test(over.message), 'past the plan minutes refused', over);
  await AvatarUsage.updateOne({ userId: c.owner, month: usageMonth() }, { $inc: { used: -19.5 } });
}

/** Ten requests at once with room for two: exactly two are accepted; a no-space script is estimated by its length; a failure gives minutes back. */
async function concurrentMeter(c: Ctx): Promise<void> {
  const { requestVideo } = await import('../videos');
  const { renderTurn } = await import('../render');
  const { default: User } = await import('../../../models/User');
  const { AvatarVideo } = await import('../../../models/AvatarVideo');
  const { AvatarUsage } = await import('../../../models/AvatarUsage');
  const { usageMonth } = await import('../usage');
  const rich = await User.create({ name: 'Rae Rich', email: `rich.avatar.${process.pid}@example.test`, provider: 'local', emailVerified: true, plan: 'pro' });
  const { personalWorkspace } = await import('../../workspaceAccess');
  const { Project } = await import('../../../models/Project');
  const ws = await personalWorkspace(String(rich._id));
  const show = await Project.create({ userId: rich._id, workspaceId: ws._id, name: 'Rich show' });
  const month = usageMonth();
  await AvatarUsage.create({ userId: rich._id, month, reserved: 0, used: 18 });
  const minute = Array(150).fill('word').join(' ');
  const ask = (key: string, script = minute) => requestVideo(String(rich._id), { requestKey: key, projectId: String(show._id), avatar: { kind: 'stock', id: 'stock-1' }, voice: { source: 'provider', id: 'avatar' }, script }, async () => undefined);
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => ask(`race-${i}`)));
  const accepted = results.filter((r) => r.ok).length;
  const m1 = await AvatarUsage.findOne({ userId: rich._id, month }).lean();
  check(accepted === 2 && results.filter((r) => !r.ok && r.code === 'plan-limit').length === 8, '10 concurrent requests with 2 min left: exactly 2 accepted', { accepted });
  check(m1?.reserved === 2 && m1.used === 18 && await AvatarVideo.countDocuments({ userId: rich._id }) === 2, 'the meter holds exactly what was accepted', m1);
  const one = await AvatarVideo.findOne({ userId: rich._id, requestKey: /^race-/ });
  await renderTurn(String(one?._id), { ...fakeDeps({ stored: 0, takes: 0 }) });
  check((await AvatarUsage.findOne({ userId: rich._id, month }).lean())?.reserved === 1, 'a failed video gives its minutes back, once');
  await renderTurn(String(one?._id), { ...fakeDeps({ stored: 0, takes: 0 }) });
  check((await AvatarUsage.findOne({ userId: rich._id, month }).lean())?.reserved === 1, 'and not twice');
  await AvatarUsage.updateOne({ userId: rich._id, month }, { $set: { used: 0 } });
  const long = await ask('long-1', 'x'.repeat(4500));
  const longRow = await AvatarVideo.findOne({ userId: rich._id, requestKey: 'long-1' }).lean();
  check(long.ok && longRow?.reservedMinutes === 5, 'a 4,500-character script with no spaces reserves 5.0 min, not 0.1', longRow?.reservedMinutes);
  await Promise.all([AvatarVideo.deleteMany({ userId: rich._id }), AvatarUsage.deleteMany({ userId: rich._id }), Project.deleteMany({ _id: show._id }), User.deleteOne({ _id: rich._id })]);
}

function fakeDeps(counts: { stored: number; takes: number }) {
  return {
    provider: () => null as never,
    speak: async () => { throw new Error('not used'); },
    store: async () => { counts.stored++; return 1234; },
    link: async (k: string) => `https://r2.invalid/${k}`,
    remove: async () => true,
    stamp: async (i: string, o: string) => { await fs.copyFile(i, o); },
    addTake: async () => { counts.takes++; await pause(50); return { recordingId: new mongoose.Types.ObjectId().toString(), durationSec: 42 }; },
  };
}

async function renderOnce(c: Ctx): Promise<void> {
  const { renderTurn, defaultRenderDeps } = await import('../render');
  const { AvatarVideo } = await import('../../../models/AvatarVideo');
  const row = await AvatarVideo.findOne({ userId: c.owner, requestKey: 'pro-1' });
  const counts = { stored: 0, takes: 0 };
  const deps = { ...fakeDeps(counts), provider: defaultRenderDeps.provider };
  const id = String(row?._id);
  const starts = await Promise.all([renderTurn(id, deps), renderTurn(id, deps)]);
  check(calls.filter((x) => x.method === 'POST' && x.url.endsWith('/videos')).length === 1 && starts.every((s) => s === 'again'), 'two turns at once ask the provider once', starts);
  const posted = calls.find((x) => x.method === 'POST' && x.url.endsWith('/videos'));
  check(posted?.body?.replica_id === 'rep-own-1' && typeof posted.body.script === 'string' && !('audio_url' in posted.body), 'own avatar speaks the script in its own voice');
  // The second turn may have polled once already (it read the row after the first saved the provider's id).
  tavus.videoPolls = 0;
  check(await renderTurn(id, deps) === 'again', 'still generating -> again');
  const ends = await Promise.all([renderTurn(id, deps), renderTurn(id, deps)]);
  const done = await AvatarVideo.findById(id).lean();
  check(ends.every((e) => e === 'done') && counts.takes === 1 && counts.stored === 1, 'stored as a take once', { ends, counts });
  check(done?.status === 'ready' && done.minutes === 0.7 && done.durationSec === 42 && Boolean(done.recordingId), 'ready, billed at its real length (42 s = 0.7 min)', done);
  check(calls.some((x) => x.method === 'DELETE' && x.url.endsWith('/videos/vid-1?hard=true')), 'the provider\'s copy is deleted');
  const { AvatarUsage } = await import('../../../models/AvatarUsage');
  const meter = await AvatarUsage.findOne({ userId: c.owner }).lean();
  check(meter?.reserved === 0 && meter.used === 0.7, 'settled: the 0.1 min reservation released and the real 0.7 min billed, though it ran past the reservation', meter);
  check(await renderTurn(id, deps) === 'done', 'a ready video does nothing more');
  const off = await AvatarVideo.create({ userId: c.owner, projectId: c.showId, requestKey: 'off-1', title: 'Off', avatar: { kind: 'stock', id: 'stock-1', name: 'Anna' }, voice: { source: 'provider', id: 'avatar' }, script: 'x', provider: 'tavus', status: 'queued', minutes: 0.1, beatAt: new Date() });
  await renderTurn(String(off._id), fakeDeps(counts));
  const offRow = await AvatarVideo.findById(off._id).lean();
  check(offRow?.status === 'failed' && offRow.minutes === 0 && /turned off/.test(offRow.error ?? ''), 'provider gone -> calm failure, nothing billed');
}

async function queueOnce(c: Ctx): Promise<void> {
  const q = await import('../../../queues/aiAvatarQueue');
  await q.aiAvatarQueue.pause(true);
  const id = String(c.recId);
  await q.enqueueAvatarRender(id);
  await q.enqueueAvatarRender(id);
  const jobs = await q.aiAvatarQueue.getJobs(['waiting', 'paused', 'delayed']);
  check(jobs.filter((j) => j.data.id === id && j.data.kind === 'render').length === 1, 'the queue holds one job per video', jobs.length);
  await q.aiAvatarQueue.obliterate({ force: true });
  await q.aiAvatarQueue.close();
}

async function deletion(c: Ctx, ownAvatarId: string): Promise<void> {
  const { deleteOwnAvatar, createOwnAvatar } = await import('../avatars');
  const { deleteAccountWithContents } = await import('../../accountDeletion');
  const { AvatarDeletionRefusal } = await import('../cleanup');
  const { AiAvatar } = await import('../../../models/AiAvatar');
  const { AvatarVideo } = await import('../../../models/AvatarVideo');
  const { default: User } = await import('../../../models/User');
  const { Project, Recording } = await import('../../../models/Project');
  const { CONSENT_VERSION } = await import('../../../utils/avatarRules');
  tavus.refuseDeletes = true;
  const refused = await deleteOwnAvatar(String(c.owner), ownAvatarId);
  check(!refused.ok && refused.status === 502 && Boolean(await AiAvatar.findById(ownAvatarId)), 'provider refuses -> 502, avatar kept');
  check(!(await deleteOwnAvatar(String(c.other), ownAvatarId)).ok && Boolean(await AiAvatar.findById(ownAvatarId)), 'someone else cannot delete it');
  tavus.refuseDeletes = false;
  const gone = await deleteOwnAvatar(String(c.owner), ownAvatarId);
  check(gone.ok && !(await AiAvatar.findById(ownAvatarId)) && calls.some((x) => x.method === 'DELETE' && x.url.endsWith('/replicas/rep-own-1?hard=true')), 'delete removes the model at the provider (hard) and the row');
  await createOwnAvatar(String(c.owner), { name: 'Again', recordingId: String(c.recId), consent: { agreed: true, version: CONSENT_VERSION, signedName: 'Sam Owner' } });
  // The take files would be removed from storage with the show; the check has none, so the show goes first.
  await Recording.deleteMany({ projectId: c.showId });
  await Project.deleteMany({ _id: c.showId });
  tavus.refuseDeletes = true;
  let thrown: unknown = null;
  try { await deleteAccountWithContents(String(c.owner)); } catch (e) { thrown = e; }
  check(thrown instanceof AvatarDeletionRefusal && Boolean(await User.findById(c.owner)) && await AiAvatar.countDocuments({ userId: c.owner }) === 1, 'account deletion stops when the provider refuses; nothing deleted');
  tavus.refuseDeletes = false;
  const deletesBefore = calls.filter((x) => x.method === 'DELETE' && x.url.includes('/replicas/')).length;
  const result = await deleteAccountWithContents(String(c.owner));
  check(Boolean(result) && !(await User.findById(c.owner)), 'account deleted');
  check(calls.filter((x) => x.method === 'DELETE' && x.url.includes('/replicas/')).length === deletesBefore + 1, 'its avatar model deleted at the provider');
  const { AvatarUsage } = await import('../../../models/AvatarUsage');
  check(await AiAvatar.countDocuments({ userId: c.owner }) === 0 && await AvatarVideo.countDocuments({ userId: c.owner }) === 0 && await AvatarUsage.countDocuments({ userId: c.owner }) === 0, 'every avatar, video and usage row gone');
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('https://tavusapi.com/') || url.startsWith('https://cdn.tavus.test/')) return fakeTavus(url, init);
    return realFetch(input, init);
  }) as typeof fetch;
  await openCheckDb('ai-avatar');
  try {
    const c = await seed();
    await avatarPlanGate(c);
    const own = await consentAndLikeness(c);
    await capsAndRateLimit(c);
    await planGate(c, own);
    await concurrentMeter(c);
    await renderOnce(c);
    await queueOnce(c);
    await deletion(c, own);
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: unknown) => { process.stdout.write(`FAIL threw: ${(e as Error).stack}\n`); process.exit(1); });
