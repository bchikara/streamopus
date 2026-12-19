/**
 * Export for LMS end to end against real storage (MinIO in CI) through its REST routes (adv-scorm-lms):
 * a Business owner's edit export (a real 6 s H.264 MP4 with a VTT and chapters), a Pro owner's export,
 * a take recorded in a team meeting, a webinar that sells tickets with a quiz poll, and a stranger.
 *   - options: what can be made, with the reasons (plan, private, size);
 *   - an embedded SCORM 1.2 package is built by the queue; its zip downloads through a signed link, opens
 *     with the strict zip reader, passes the SCORM checks, carries the video byte for byte, and holds no
 *     storage key, credential or server secret;
 *   - a streamed SCORM 2004 package plays from /api/lms/stream/<token> (302 to the file), the token is
 *     only stored as its hash; a wrong token, a revoked link, an expired date, a trashed edit, a suspended
 *     owner, or a video that became private (meeting) answers 404;
 *   - refusals: Pro plan (403 plan, USAGE_ENFORCE on), streamed for a meeting take (409 private), a video
 *     over the cap (413), a stranger (404 everywhere), a webinar that sells tickets (streamed refused) with
 *     its quiz poll counted and carried into the package;
 *   - deleting a package, expiring its zip, deleting its export and deleting the account remove the zips.
 *
 *   run:   npx tsx src/services/lms/__checks__/lms-r2.check.ts
 *   needs: Mongo (CHECK_MONGO_URI, its own database), redis-server (a throwaway one is started), ffmpeg,
 *          and R2 or MinIO keys in .env or the environment. Every object it writes is removed at the end.
 */
import dotenv from 'dotenv';
dotenv.config();
import os from 'os';
import path from 'path';
import type { Server } from 'http';
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { check, finish, freePort, request, throwawayRedis, until, type Answer } from '../../publicApi/__checks__/harness';
import { Seeder, id } from '../../__checks__/accountSeed';
import { readPackZip } from '../../../utils/packZip';
import { validateScorm } from '../../../utils/scormValidate';

type Id = mongoose.Types.ObjectId;
process.env.USAGE_ENFORCE = 'true';
process.env.LMS_PACKAGE_MAX_MB = '1';
const BASE = `uploads/check-lms/${process.pid}`;
const tmp = mkdtempSync(path.join(os.tmpdir(), 'cue-lms-r2-'));
let port = 0;

const call = (token: string | null, method: string, p: string, body?: unknown): Promise<Answer> =>
  request(port, method, p, { headers: { Connection: 'close', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body });

function makeVideo(): Buffer {
  const out = path.join(tmp, 'v.mp4');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=6:size=160x120:rate=10', '-f', 'lavfi', '-i', 'sine=duration=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out]);
  return readFileSync(out);
}

async function app(): Promise<Server> {
  const express = (await import('express')).default;
  const a = express();
  a.use(express.json());
  a.use((await import('cookie-parser')).default());
  a.use('/api/lms', (await import('../../../routes/lmsRoutes')).default);
  port = await freePort();
  return new Promise((r) => { const s = a.listen(port, '127.0.0.1', () => r(s)); });
}

async function load() {
  const P = await import('../../../models/Project');
  return {
    P, User: (await import('../../../models/User')).default, Session: (await import('../../../models/Session')).default,
    Webinar: (await import('../../../models/Webinar')).default, Interaction: (await import('../../../models/Interaction')).default,
    Track: (await import('../../../models/Track')).Track, Lms: (await import('../../../models/LmsPackage')).LmsPackage, r2: await import('../../r2Service'), jwt: await import('../../../utils/jwt'),
    store: await import('../store'), exportStore: await import('../../export/exportStore'),
  };
}
type M = Awaited<ReturnType<typeof load>>;

interface World { owner: Id; ownerToken: string; proToken: string; strangerToken: string; exportId: string; meetingExport: string; proExport: string; bigExport: string; editId: Id; sessionId: string; video: Buffer }

async function exportRow(seed: Seeder, m: M, u: Id, name: string, opts: { sessionKind?: 'show' | 'meeting'; sizeBytes?: number; key: string }): Promise<{ id: string; edit: Id }> {
  const show = await seed.put(m.P.Project, { userId: u, name: `${name} show`, recordings: [], edits: [], exports: [] });
  const session = await seed.put(m.Session, { shareToken: String(id()), userId: u, projectId: show, name: `${name} session`, kind: opts.sessionKind ?? 'show', status: 'ended' });
  const take = await seed.put(m.P.Recording, { projectId: show, sessionId: session, name: `${name} take`, duration: 6, status: 'ready', tracks: [], participants: [], trackIds: [] });
  const edit = await seed.put(m.P.Edit, { projectId: show, recordingId: take, userId: u, name: `${name} edit`, timeline: {}, rev: 1, duration: 6 });
  const ex = await seed.put(m.P.Export, {
    projectId: show, recordingId: take, editId: edit, userId: u, name, kind: 'video', format: 'mp4', status: 'ready', durationSec: 6,
    chapters: [{ start: 0, title: 'Start' }, { start: 3, title: 'Middle' }],
    files: [{ key: opts.key, name: `${name}.mp4`, sizeBytes: opts.sizeBytes ?? 1000, contentType: 'video/mp4' }, { key: `${BASE}/cap.vtt`, name: `${name}.vtt`, sizeBytes: 60, contentType: 'text/vtt' }],
  });
  return { id: String(ex), edit };
}

async function seedWorld(seed: Seeder, m: M): Promise<World> {
  const video = makeVideo();
  await m.r2.putBuffer(`${BASE}/v.mp4`, video, 'video/mp4');
  await m.r2.putBuffer(`${BASE}/cap.vtt`, Buffer.from('WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.000\nWelcome\n'), 'text/vtt');
  const mk = async (plan: string, name: string) => m.User.create({ email: `${name}-${String(id())}@example.test`, name, password: 'CheckPass123!', provider: 'local', emailVerified: true, plan });
  const owner = await mk('business', 'Owner'); const pro = await mk('pro', 'Pro'); const stranger = await mk('business', 'Stranger');
  const o = owner._id as Id;
  const main = await exportRow(seed, m, o, 'Onboarding', { key: `${BASE}/v.mp4`, sizeBytes: video.length });
  const meeting = await exportRow(seed, m, o, 'Standup', { key: `${BASE}/v.mp4`, sessionKind: 'meeting', sizeBytes: video.length });
  const big = await exportRow(seed, m, o, 'Long', { key: `${BASE}/v.mp4`, sizeBytes: 5 * 1024 * 1024 });
  const proEx = await exportRow(seed, m, pro._id as Id, 'ProCourse', { key: `${BASE}/v.mp4`, sizeBytes: video.length });
  const show = await seed.put(m.P.Project, { userId: o, name: 'Webinar show', recordings: [], edits: [], exports: [] });
  const ws = await seed.put(m.Session, { shareToken: String(id()), userId: o, projectId: show, name: 'Live class', kind: 'show', status: 'ended', endedAt: new Date() });
  await seed.put(m.Webinar, { userId: o, sessionId: ws, publicId: String(id()), replay: { enabled: true, exportId: new mongoose.Types.ObjectId(main.id), expiresDays: null }, tickets: { enabled: true, price: 500, currency: 'usd', refundPolicy: 'none', replaySales: false } });
  await seed.put(m.Interaction, { sessionId: ws, savedAt: new Date(), state: { polls: [
    { id: 'p1', kind: 'single', question: 'Which is right?', options: [{ id: 'a', label: 'This' }, { id: 'b', label: 'That' }], quiz: true, correct: ['b'], showResults: true, status: 'closed', createdAt: 0, openedAt: 0, closedAt: 1, votes: {} },
    { id: 'p2', kind: 'words', question: 'One word?', options: [], quiz: false, correct: [], showResults: true, status: 'closed', createdAt: 0, openedAt: 0, closedAt: 1, votes: {} },
  ] } });
  return {
    owner: o, ownerToken: m.jwt.generateAccessToken(owner), proToken: m.jwt.generateAccessToken(pro), strangerToken: m.jwt.generateAccessToken(stranger),
    exportId: main.id, meetingExport: meeting.id, proExport: proEx.id, bigExport: big.id, editId: main.edit, sessionId: String(ws), video,
  };
}

const LIMITS = { maxFiles: 20, maxFileBytes: 50 * 1024 * 1024, maxTotalBytes: 50 * 1024 * 1024, maxRatio: 1000 };
const fetchBytes = async (url: string): Promise<Buffer> => Buffer.from(await (await fetch(url)).arrayBuffer());

async function ready(m: M, packageId: string): Promise<boolean> {
  return until(async () => (await m.Lms.findById(packageId).select('status').lean<{ status: string }>())?.status === 'ready', 60_000);
}

const SECRETS = (): string[] => [process.env.R2_ACCESS_KEY_ID, process.env.R2_SECRET_ACCESS_KEY, process.env.JWT_SECRET, process.env.MONGODB_URI, process.env.R2_ENDPOINT, BASE, 'uploads/'].filter((s): s is string => Boolean(s && s.length > 3));

async function optionsStep(w: World): Promise<void> {
  const o = await call(w.ownerToken, 'GET', `/api/lms/options?export=${w.exportId}`);
  const b = o.body as Record<string, { ok?: boolean; why?: string } | number | boolean | string>;
  check(o.status === 200 && (b.plan as { ok: boolean }).ok && (b.streamed as { ok: boolean }).ok && (b.embedded as { ok: boolean }).ok, 'options: everything allowed for a Business show', o.body);
  check(b.captions === true && b.chapters === 2 && b.quizQuestions === 0, 'options: captions and chapters seen', o.body);
  const meet = await call(w.ownerToken, 'GET', `/api/lms/options?export=${w.meetingExport}`);
  check(((meet.body.streamed as { ok: boolean; why: string }).ok === false) && /team meeting/.test((meet.body.streamed as { why: string }).why), 'options: streaming off for a meeting take, with the reason', meet.body);
  const big = await call(w.ownerToken, 'GET', `/api/lms/options?export=${w.bigExport}`);
  check((big.body.embedded as { ok: boolean }).ok === false && (big.body.defaults as { mode: string }).mode === 'streamed', 'options: over the cap, inside is off and streaming is the default', big.body);
  const pro = await call(w.proToken, 'GET', `/api/lms/options?export=${w.proExport}`);
  check((pro.body.plan as { ok: boolean }).ok === false && /Business/.test((pro.body.plan as { why: string }).why), 'options: Pro is told it is a Business feature', pro.body);
  const web = await call(w.ownerToken, 'GET', `/api/lms/options?webinar=${w.sessionId}`);
  check(web.status === 200 && (web.body.streamed as { ok: boolean }).ok === false && web.body.quizQuestions === 1, 'options: a paid webinar replay cannot stream; its quiz poll counts', web.body);
  for (const [path, what] of [[`/api/lms/options?export=${w.exportId}`, 'options'], [`/api/lms/packages?export=${w.exportId}`, 'list'], [`/api/lms/options?webinar=${w.sessionId}`, 'webinar options']] as const) {
    check((await call(w.strangerToken, 'GET', path)).status === 404, `stranger: ${what} is 404`);
  }
  check((await call(null, 'GET', `/api/lms/options?export=${w.exportId}`)).status === 401, 'signed out: 401');
}

async function refusalsStep(w: World): Promise<void> {
  const pro = await call(w.proToken, 'POST', '/api/lms/packages', { export: w.proExport });
  check(pro.status === 403 && pro.body.code === 'plan', 'Pro plan refused with code plan', pro.body);
  const meet = await call(w.ownerToken, 'POST', '/api/lms/packages', { export: w.meetingExport, mode: 'streamed' });
  check(meet.status === 409 && meet.body.code === 'private', 'streamed meeting take refused as private', meet.body);
  const big = await call(w.ownerToken, 'POST', '/api/lms/packages', { export: w.bigExport, mode: 'embedded' });
  check(big.status === 413 && big.body.code === 'too-large', 'a video over the cap cannot go inside', big.body);
  const web = await call(w.ownerToken, 'POST', '/api/lms/packages', { webinar: w.sessionId, mode: 'streamed' });
  check(web.status === 409, 'a paid webinar replay cannot stream', web.body);
  const bad = await call(w.ownerToken, 'POST', '/api/lms/packages', { export: w.exportId, version: 'scorm3' });
  check(bad.status === 400, 'a bad version is 400', bad.body);
  check((await call(w.strangerToken, 'POST', '/api/lms/packages', { export: w.exportId })).status === 404, 'stranger cannot make one');
}

async function embeddedStep(m: M, w: World): Promise<string> {
  const made = await call(w.ownerToken, 'POST', '/api/lms/packages', { export: w.exportId, version: 'scorm12', mode: 'embedded', passPercent: 80 });
  const pid = String((made.body.package as { id?: string } | undefined)?.id);
  check(made.status === 202 && (made.body.package as { status: string }).status === 'queued', 'embedded 1.2 accepted (202, queued)', made.body);
  check(await ready(m, pid), 'the queue built it');
  const list = await call(w.ownerToken, 'GET', `/api/lms/packages?export=${w.exportId}`);
  const row = (list.body.packages as Array<{ id: string; status: string; fileName: string; sizeBytes: number }>).find((p) => p.id === pid);
  check(row?.status === 'ready' && row.fileName === 'Onboarding-scorm12.zip' && row.sizeBytes > w.video.length, 'listed ready with its name and size', row);
  check(!JSON.stringify(list.body).includes(BASE), 'the list holds no storage key');
  check((await call(w.strangerToken, 'GET', `/api/lms/packages/${pid}/download`)).status === 404, 'stranger cannot download it');
  const dl = await call(w.ownerToken, 'GET', `/api/lms/packages/${pid}/download`);
  check(dl.status === 200 && typeof dl.body.url === 'string' && dl.body.expiresInSec === 600, 'a 10-minute signed link', dl.body);
  const zip = readPackZip(await fetchBytes(String(dl.body.url)), LIMITS);
  check(zip.ok, 'the zip opens with the strict reader', zip.ok ? undefined : zip.message);
  if (!zip.ok) return pid;
  const names = zip.files.map((f) => f.path);
  const manifest = zip.files.find((f) => f.path === 'imsmanifest.xml')?.data.toString('utf8') ?? '';
  const v = validateScorm(manifest, 'scorm12', names.filter((n) => n !== 'imsmanifest.xml'));
  check(v.ok && v.warnings.length === 0, 'its manifest passes the SCORM checks', v);
  check(Buffer.compare(zip.files.find((f) => f.path === 'video.mp4')?.data ?? Buffer.alloc(0), w.video) === 0, 'the video inside, byte for byte');
  check(/Welcome/.test(zip.files.find((f) => f.path === 'captions.vtt')?.data.toString() ?? '') && /"passPercent":80/.test(zip.files.find((f) => f.path === 'course.js')?.data.toString() ?? ''), 'captions and the 80% rule inside');
  const text = zip.files.filter((f) => f.path !== 'video.mp4').map((f) => f.data.toString('utf8')).join('\n');
  const leaked = SECRETS().filter((s) => text.includes(s));
  check(leaked.length === 0, 'no storage key, credential or server secret inside', leaked.map((s) => s.slice(0, 6)));
  return pid;
}

async function streamedStep(m: M, w: World): Promise<void> {
  const made = await call(w.ownerToken, 'POST', '/api/lms/packages', { export: w.exportId, version: 'scorm2004', mode: 'streamed', streamDays: 30 });
  const pid = String((made.body.package as { id?: string } | undefined)?.id);
  check(made.status === 202 && await ready(m, pid), 'streamed 2004 built');
  const dl = await call(w.ownerToken, 'GET', `/api/lms/packages/${pid}/download`);
  const zip = readPackZip(await fetchBytes(String(dl.body.url)), LIMITS);
  const html = zip.ok ? zip.files.find((f) => f.path === 'index.html')?.data.toString() ?? '' : '';
  const token = /\/api\/lms\/stream\/([A-Za-z0-9_-]{43})/.exec(html)?.[1] ?? '';
  check(zip.ok && !zip.files.some((f) => f.path === 'video.mp4') && token.length === 43, 'the zip has no video and a stream link', zip.ok ? zip.files.map((f) => f.path) : zip.message);
  const stored = await m.Lms.findById(pid).select('+streamHash streamUntil').lean<{ streamHash?: string; streamUntil?: Date }>();
  check(Boolean(stored?.streamHash) && stored?.streamHash !== token && !JSON.stringify(stored).includes(token), 'only the hash of the token is stored');
  check(Math.abs((stored?.streamUntil?.getTime() ?? 0) - Date.now() - 30 * 86_400_000) < 120_000, 'the link ends in 30 days');
  const s = await request(port, 'GET', `/api/lms/stream/${token}`);
  check(s.status === 302 && typeof s.headers.location === 'string' && s.headers['cache-control'] === 'no-store', 'stream: 302 to the file, not cached', s.status);
  check(Buffer.compare(await fetchBytes(String(s.headers.location)), w.video) === 0, 'stream: the redirect plays the export, byte for byte');
  check((await request(port, 'GET', `/api/lms/stream/${'A'.repeat(43)}`)).status === 404 && (await request(port, 'GET', '/api/lms/stream/short')).status === 404, 'stream: a wrong token is 404');
  await m.P.Edit.updateOne({ _id: w.editId }, { $set: { deletedAt: new Date() } });
  check((await request(port, 'GET', `/api/lms/stream/${token}`)).status === 404, 'stream: 404 once the edit is in the Trash');
  await m.P.Edit.updateOne({ _id: w.editId }, { $unset: { deletedAt: '' } });
  check((await request(port, 'GET', `/api/lms/stream/${token}`)).status === 302, 'stream: back after a restore');
  await m.Lms.updateOne({ _id: pid }, { $set: { streamUntil: new Date(Date.now() - 1000) } });
  check((await request(port, 'GET', `/api/lms/stream/${token}`)).status === 404, 'stream: 404 after its date');
  await m.Lms.updateOne({ _id: pid }, { $set: { streamUntil: new Date(Date.now() + 86_400_000) } });
  const take = await m.P.Export.findById(w.exportId).select('recordingId').lean<{ recordingId: Id }>();
  const rec = await m.P.Recording.findById(take?.recordingId).select('sessionId').lean<{ sessionId: Id }>();
  await m.Session.updateOne({ _id: rec?.sessionId }, { $set: { kind: 'meeting' } });
  check((await request(port, 'GET', `/api/lms/stream/${token}`)).status === 404, 'stream: 404 once the video became private');
  await m.Session.updateOne({ _id: rec?.sessionId }, { $set: { kind: 'show' } });
  const { forgetSuspension } = await import('../../trust/holds');
  await m.User.updateOne({ _id: w.owner }, { $set: { suspension: { at: new Date(), reason: 'check' } } });
  forgetSuspension(String(w.owner));
  check((await request(port, 'GET', `/api/lms/stream/${token}`)).status === 404, 'stream: 404 while the owner is suspended');
  await m.User.updateOne({ _id: w.owner }, { $unset: { suspension: '' } });
  forgetSuspension(String(w.owner));
  check((await request(port, 'GET', `/api/lms/stream/${token}`)).status === 302, 'stream: back once the suspension is lifted');
  check((await call(w.strangerToken, 'POST', `/api/lms/packages/${pid}/revoke`)).status === 404, 'stranger cannot revoke');
  const rv = await call(w.ownerToken, 'POST', `/api/lms/packages/${pid}/revoke`);
  check(rv.status === 200 && (rv.body.package as { stream: { revoked: boolean; active: boolean } }).stream.revoked, 'revoked', rv.body);
  check((await request(port, 'GET', `/api/lms/stream/${token}`)).status === 404, 'stream: 404 after revoking');
}

async function webinarStep(m: M, w: World): Promise<void> {
  const made = await call(w.ownerToken, 'POST', '/api/lms/packages', { webinar: w.sessionId, version: 'scorm12', mode: 'embedded', quiz: true });
  const pid = String((made.body.package as { id?: string } | undefined)?.id);
  check(made.status === 202 && await ready(m, pid), 'webinar replay package built', made.body);
  const row = await m.Lms.findById(pid).lean<{ quizQuestions?: number; source: string; sessionId?: Id }>();
  check(row?.quizQuestions === 1 && row.source === 'webinar' && String(row.sessionId) === w.sessionId, 'the quiz poll went in', row);
  const dl = await call(w.ownerToken, 'GET', `/api/lms/packages/${pid}/download`);
  const zip = readPackZip(await fetchBytes(String(dl.body.url)), LIMITS);
  const course = zip.ok ? zip.files.find((f) => f.path === 'course.js')?.data.toString() ?? '' : '';
  const manifest = zip.ok ? zip.files.find((f) => f.path === 'imsmanifest.xml')?.data.toString() ?? '' : '';
  check(course.includes('Which is right?') && !course.includes('One word?') && manifest.includes('<adlcp:masteryscore>70</adlcp:masteryscore>'), 'quiz question in the course, word cloud left out, mastery score in the manifest');
  check((await call(w.strangerToken, 'GET', `/api/lms/packages?webinar=${w.sessionId}`)).status === 404, 'stranger cannot list the webinar packages');
}

/**
 * A webinar's replay belongs to the show its take is filed under, not the one its session names
 * (Session.projectId is the host's to change): a host pointing their session at a show of their own
 * cannot package a recording filed in someone else's show.
 */
async function movedSessionStep(seed: Seeder, m: M, w: World): Promise<void> {
  const ownerShow = await seed.put(m.P.Project, { userId: w.owner, name: 'Owner team show', recordings: [], edits: [], exports: [] });
  const host = await m.User.create({ email: `host-${String(id())}@example.test`, name: 'Former member', password: 'CheckPass123!', provider: 'local', emailVerified: true, plan: 'business' });
  const own = await seed.put(m.P.Project, { userId: host._id, name: 'Host own show', recordings: [], edits: [], exports: [] });
  const session = await seed.put(m.Session, { shareToken: String(id()), userId: host._id, projectId: own, name: 'Moved class', kind: 'show', status: 'ended', endedAt: new Date() });
  await seed.put(m.Webinar, { userId: host._id, sessionId: session, publicId: String(id()), replay: { enabled: true, exportId: null, expiresDays: null } });
  const take = await seed.put(m.P.Recording, { projectId: ownerShow, sessionId: session, name: 'Owner take', duration: 6, status: 'ready', tracks: [], participants: [], trackIds: [] });
  await seed.put(m.Track, { recordingId: take, participantId: host._id, sourceId: 'program', sourceType: 'program', sourceName: 'Program', type: 'video', s3Bucket: 'b', s3Key: `${BASE}/v.mp4`, url: '', name: 'replay.mp4', status: 'ready' });
  const token = m.jwt.generateAccessToken(host);
  const opts = await call(token, 'GET', `/api/lms/options?webinar=${String(session)}`);
  const made = await call(token, 'POST', '/api/lms/packages', { webinar: String(session), mode: 'embedded' });
  check(opts.status === 404 && made.status === 404, "a session pointed at the host's own show cannot package a take filed in another show", { opts: opts.status, made: made.status });
}

async function lifecycleStep(m: M, w: World, embeddedId: string): Promise<void> {
  const keyOf = async (pid: string) => (await m.Lms.findById(pid).select('key').lean<{ key?: string }>())?.key;
  const key = await keyOf(embeddedId);
  await m.store.expirePackages(new Date(Date.now() + 8 * 86_400_000));
  check(!(await keyOf(embeddedId)) && key !== undefined && (await m.r2.objectSize(key)) === null, 'after 7 days the zip is deleted');
  const exp = await call(w.ownerToken, 'GET', `/api/lms/packages/${embeddedId}/download`);
  check(exp.status === 409 && /expired/.test(String(exp.body.message)), 'an expired package says so', exp.body);
  const list = await call(w.ownerToken, 'GET', `/api/lms/packages?export=${w.exportId}`);
  check((list.body.packages as Array<{ id: string; status: string }>).find((p) => p.id === embeddedId)?.status === 'expired', 'listed as expired');
  const again = await call(w.ownerToken, 'POST', '/api/lms/packages', { export: w.exportId });
  const pid = String((again.body.package as { id?: string } | undefined)?.id);
  check(await ready(m, pid), 'a new package');
  const k2 = await keyOf(pid);
  check((await call(w.strangerToken, 'DELETE', `/api/lms/packages/${pid}`)).status === 404, 'stranger cannot delete');
  check((await call(w.ownerToken, 'DELETE', `/api/lms/packages/${pid}`)).status === 200 && !(await m.Lms.exists({ _id: pid })) && (await m.r2.objectSize(k2 ?? 'x')) === null, 'deleting removes the row and the zip');
  const third = await call(w.ownerToken, 'POST', '/api/lms/packages', { export: w.exportId });
  const p3 = String((third.body.package as { id?: string } | undefined)?.id);
  check(await ready(m, p3), 'another package');
  const k3 = await keyOf(p3);
  await m.exportStore.purgeExports({ _id: new mongoose.Types.ObjectId(w.exportId) });
  check(!(await m.Lms.exists({ source: 'export', exportId: w.exportId })) && (await m.r2.objectSize(k3 ?? 'x')) === null, 'deleting the export deletes its packages and zips');
  await m.store.purgePackages({ userId: w.owner });
  check(!(await m.Lms.exists({ userId: w.owner })), "the account's packages go with it");
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('lms-r2');
  const m = await load();
  const seed = new Seeder();
  let server: Server | null = null;
  try {
    const w = await seedWorld(seed, m);
    server = await app();
    await optionsStep(w);
    await refusalsStep(w);
    const embedded = await embeddedStep(m, w);
    await streamedStep(m, w);
    await webinarStep(m, w);
    await movedSessionStep(seed, m, w);
    await lifecycleStep(m, w, embedded);
  } finally {
    server?.close();
    await m.store.purgePackages({});
    for (const k of ['v.mp4', 'cap.vtt']) await m.r2.deleteObject(`${BASE}/${k}`);
    await seed.cleanUp();
    await closeCheckDb();
    redis.kill();
    rmSync(tmp, { recursive: true, force: true });
  }
  finish();
}

void main().catch((e: Error) => { check(false, 'the check ran', e.stack); finish(); });
