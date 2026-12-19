/**
 * Trust and safety and the admin console through the real routes, against a
 * real Mongo and a throwaway Redis (routes/trustRoutes.ts, routes/adminRoutes.ts,
 * middleware/viewAsGuard.ts and every public gate):
 *   - every /api/admin route: signed out 401, a normal account 403, staff 200;
 *   - a report on a watch page, staff take it down: watch page and replay 410,
 *     the owner emailed (outbox) with how to appeal; restore brings it back;
 *   - a review link taken down answers 410;
 *   - suspension: sign-in 403, old tokens 401, API keys 403, podcast feed 410,
 *     scheduled posts held; unsuspend reverses it and releases the posts;
 *   - view as: reads work, every write 403, admin routes 403, Mongoose writes
 *     inside a view-as request throw; start and end are audit-logged;
 *   - view as (security review 2026-12-10, ./viewAsCases.ts): only allowlisted
 *     reads answer, each shared side-effect helper refuses inside a view, real
 *     side-effecting GETs change nothing, the database is unchanged after;
 *   - DMCA: notice, takedown with a strike, owner-only case view (others 404),
 *     counter-notice, no restore before the wait, restore after; three strikes
 *     suspend; no mass assignment on plan changes; the report limiter;
 *   - security review 2026-12-10: a notice over several owners is one case per
 *     owner; every public webinar route (calendar files, waiting music,
 *     certificates, paid checkout) honours a takedown; no path suspends a
 *     staff account or the acting staff member.
 *
 *   run:   npx tsx src/services/trust/__checks__/trust-admin-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server, default localhost:27017; a
 *          database of its own, utils/__checks__/checkDb.ts) and redis-server
 *          (a throwaway one on a free port; never the shared Redis).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import mongoose from 'mongoose';
import { check, finish, freePort, request, throwawayRedis, type Answer } from '../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { mountViewAsRoutes, seedViewAsData, viewAsHelpers, viewAsReads } from './viewAsCases';

const STAFF = new mongoose.Types.ObjectId();
const OUTBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-trust-outbox-'));
const STAFF2 = new mongoose.Types.ObjectId();
process.env.SUPPORT_STAFF_IDS = `${String(STAFF)},${String(STAFF2)}`;
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = OUTBOX;
process.env.SOCIAL_QUEUE_PREFIX = `cue-trust-check-${process.pid}`;
process.env.R2_ENDPOINT = 'https://r2.example.test';
process.env.R2_ACCESS_KEY_ID = 'check';
process.env.R2_SECRET_ACCESS_KEY = 'check';
process.env.STRIPE_SECRET_KEY = '';

type Id = mongoose.Types.ObjectId;
interface People { owner: Id; other: Id; staffToken: string; ownerToken: string; otherToken: string }
let port = 0;
const PASSWORD = 'CheckPass123!';

const call = (method: string, p: string, opts: { token?: string; cookie?: string; body?: unknown } = {}): Promise<Answer> =>
  request(port, method, p, { headers: { Connection: 'close', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}), ...(opts.cookie ? { Cookie: opts.cookie } : {}) }, body: opts.body });

function outboxHas(kind: string, to: string): boolean {
  return fs.readdirSync(OUTBOX).some((f) => { const m = JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as { to?: string; subject?: string; kind?: string; text?: string }; return m.to === to && (m.kind === kind || JSON.stringify(m).includes(kind)); });
}
const until = async (fn: () => boolean, ms = 3000): Promise<boolean> => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return fn(); };

async function people(): Promise<People> {
  const User = (await import('../../../models/User')).default;
  const { generateAccessToken } = await import('../../../utils/jwt');
  const make = async (id: Id | undefined, email: string, name: string) => User.create({ ...(id ? { _id: id } : {}), email, name, password: PASSWORD, provider: 'local', emailVerified: true });
  const staff = await make(STAFF, 'staff@example.test', 'Staff Sam');
  const owner = await make(undefined, 'owner@example.test', 'Owner Olu');
  const other = await make(undefined, 'other@example.test', 'Other Ora');
  return { owner: owner._id as Id, other: other._id as Id, staffToken: generateAccessToken(staff), ownerToken: generateAccessToken(owner), otherToken: generateAccessToken(other) };
}

const ADMIN_ROUTES: Array<[string, string]> = [
  ['GET', '/api/admin/me'], ['GET', '/api/admin/users?q=owner'], ['GET', '/api/admin/users/OWNER'], ['POST', '/api/admin/users/OWNER/suspend'],
  ['POST', '/api/admin/users/OWNER/unsuspend'], ['POST', '/api/admin/users/OWNER/resend-verification'], ['POST', '/api/admin/users/OWNER/sign-out-everywhere'],
  ['POST', '/api/admin/users/OWNER/plan'], ['POST', '/api/admin/users/OWNER/refund'], ['POST', '/api/admin/users/OWNER/view-as'], ['GET', '/api/admin/audit'],
  ['GET', '/api/admin/reports'], ['GET', '/api/admin/reports/REPORT'], ['POST', '/api/admin/reports/REPORT/action'], ['POST', '/api/admin/reports/REPORT/restore'],
  ['GET', '/api/admin/dmca'], ['GET', '/api/admin/dmca/REPORT'], ['POST', '/api/admin/dmca/REPORT/takedown'],
];

async function staffOnly(p: People): Promise<void> {
  const fake = String(new mongoose.Types.ObjectId());
  for (const [method, raw] of ADMIN_ROUTES) {
    const url = raw.replace('OWNER', String(p.owner)).replace('REPORT', fake);
    check((await call(method, url)).status === 401, `admin ${method} ${raw}: signed out 401`);
    const as = await call(method, url, { token: p.ownerToken, ...(method === 'GET' ? {} : { body: {} }) });
    check(as.status === 403, `admin ${method} ${raw}: not staff 403`, as.status);
  }
  check((await call('GET', '/api/admin/me', { token: p.staffToken })).status === 200, 'admin: staff get in');
  check((await call('GET', `/api/admin/users/${p.owner}`, { token: p.staffToken })).status === 200, 'admin: staff open an account');
  const self = await call('POST', `/api/admin/users/${STAFF}/suspend`, { token: p.staffToken, body: { reason: 'other', note: 'testing' } });
  check(self.status === 403, 'admin: staff cannot suspend a staff account', self.status);
}

interface Webinarish { token: string; webinarId: Id; sessionId: Id }

async function webinar(owner: Id): Promise<Webinarish> {
  const Session = (await import('../../../models/Session')).default;
  const Webinar = (await import('../../../models/Webinar')).default;
  const Registrant = (await import('../../../models/Registrant')).default;
  const { watchToken, newNonce, hashWatchToken } = await import('../../../utils/watchToken');
  const { watchSecret } = await import('../../../config/secrets');
  const sid = new mongoose.Types.ObjectId();
  const start = Date.now() + 86_400_000;
  const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
  const day = new Date(start); day.setUTCHours(0, 0, 0, 0);
  await Session.collection.insertOne({ _id: sid, shareToken: String(sid), userId: owner, name: 'Reported show', date: day, startTime: hhmm(start), endTime: hhmm(start + 3600_000), timezone: 'UTC', status: 'scheduled' });
  const w = await Webinar.create({ userId: owner, sessionId: sid });
  const nonce = newNonce();
  const token = watchToken(watchSecret(), nonce);
  await Registrant.create({ webinarId: w._id, sessionId: sid, userId: owner, email: 'viewer@example.test', name: 'Viewer', consentAt: new Date(), consentText: 'x', nonce, tokenHash: hashWatchToken(token) });
  return { token, webinarId: w._id as Id, sessionId: sid };
}

async function reportFlow(p: People, w: Webinarish): Promise<void> {
  const { TrustReport } = await import('../../../models/TrustReport');
  check((await call('GET', `/api/webinars/watch/${w.token}`)).status === 200, 'report: watch page opens before');
  const bad = await call('POST', '/api/trust/reports', { body: { target: { kind: 'webinar', token: w.token }, reason: 'nope' } });
  check(bad.status === 400, 'report: bad reason 400');
  const missing = await call('POST', '/api/trust/reports', { body: { target: { kind: 'webinar', token: 'x'.repeat(43) }, reason: 'spam' } });
  check(missing.status === 404, 'report: unknown page 404');
  const sent = await call('POST', '/api/trust/reports', { body: { target: { kind: 'webinar', token: w.token }, reason: 'harassment', details: 'Targets a guest', email: 'viewer@example.test', status: 'actioned' } });
  check(sent.status === 201, 'report: sent', sent.body);
  const row = await TrustReport.findOne({ 'target.id': w.webinarId }).lean();
  check(row?.status === 'open' && String(row.target.ownerId) === String(p.owner), 'report: stored open with the owner (status in the body ignored)');
  check(!JSON.stringify(row).includes(w.token), 'report: the watch token is never stored');
  const id = String(row?._id);
  const noNote = await call('POST', `/api/admin/reports/${id}/action`, { token: p.staffToken, body: { action: 'takedown' } });
  check(noNote.status === 400, 'report: takedown needs a note');
  const down = await call('POST', `/api/admin/reports/${id}/action`, { token: p.staffToken, body: { action: 'takedown', note: 'Harassment confirmed' } });
  check(down.status === 200 && (down.body.report as { down?: boolean }).down === true, 'report: taken down', down.body);
  check((await call('GET', `/api/webinars/watch/${w.token}`)).status === 410, 'report: watch page 410 after takedown');
  check((await call('GET', `/api/webinars/watch/${w.token}/replay?json=1`)).status === 410, 'report: replay 410 after takedown');
  check((await call('GET', `/api/webinars/watch/${w.token}/captions.vtt`)).status === 410, 'report: replay captions 410 after takedown');
  const { default: Webinar } = await import('../../../models/Webinar');
  await Webinar.updateOne({ _id: w.webinarId }, { $set: { slug: 'trust-check-held' } });
  check((await call('GET', '/api/webinars/public/trust-check-held')).status === 410, 'report: the page by its custom address 410 after takedown');
  check(await until(() => outboxHas('content_taken_down', 'owner@example.test')), 'report: owner emailed about the takedown');
  check((await call('POST', `/api/admin/reports/${id}/action`, { token: p.staffToken, body: { action: 'dismiss' } })).status === 409, 'report: handled once');
  const { StaffAudit } = await import('../../../models/StaffAudit');
  check(Boolean(await StaffAudit.exists({ action: 'report.takedown', actorId: STAFF })), 'report: takedown audit-logged');
  const back = await call('POST', `/api/admin/reports/${id}/restore`, { token: p.staffToken, body: { note: 'Appeal upheld' } });
  check(back.status === 200 && (await call('GET', `/api/webinars/watch/${w.token}`)).status === 200, 'report: restore brings the page back');
}

async function reviewFlow(p: People): Promise<void> {
  const { Project, Recording } = await import('../../../models/Project');
  const { ShareLink } = await import('../../../models/ShareLink');
  const { newReviewToken } = await import('../../../utils/reviewToken');
  const { takeDown, restore } = await import('../takedown');
  const proj = await Project.create({ userId: p.owner, name: 'Show' });
  const rec = await Recording.create({ projectId: proj._id, name: 'Take one', status: 'ready', duration: 12 });
  const t = newReviewToken();
  await ShareLink.create({ ownerId: p.owner, projectId: proj._id, recordingId: rec._id, kind: 'take', tokenHash: t.hash, sealed: 'x', access: 'view' });
  const { shareByToken } = await import('../../review/shares');
  check('share' in (await shareByToken(t.token)), 'review: link opens before');
  await takeDown({ kind: 'review', id: rec._id as Id, ownerId: p.owner, label: 'Take one' }, { by: String(STAFF), reason: 'spam' });
  const held = await shareByToken(t.token);
  check('status' in held && held.status === 410, 'review: link 410 after takedown', held);
  await restore({ kind: 'review', id: rec._id as Id, ownerId: p.owner, label: 'Take one' });
  check('share' in (await shareByToken(t.token)), 'review: link back after restore');
}

async function suspension(p: People): Promise<void> {
  const { SocialPost } = await import('../../../models/SocialPost');
  const { Podcast } = await import('../../../models/Podcast');
  const { createKey } = await import('../../developer/apiKeys');
  const key = await createKey(String(p.owner), { name: 'k', scopes: ['shows:read'] });
  check((await call('GET', '/api/v1/shows', { token: key.secret })).status === 200, 'suspend: API key works before');
  await Podcast.create({ userId: p.owner, slug: 'checkpod01', guid: 'g-check', title: 'Pod' });
  check((await call('GET', '/api/pod/checkpod01/feed.xml')).status === 200, 'suspend: feed works before');
  const post = await SocialPost.collection.insertOne({ userId: p.owner, workspaceId: new mongoose.Types.ObjectId(), accountId: new mongoose.Types.ObjectId(), platform: 'youtube', accountName: 'Ch', status: 'scheduled', scheduledAt: new Date(Date.now() + 86_400_000), source: { kind: 'clip', id: new mongoose.Types.ObjectId() }, attempts: 0, jobSeq: 0, createdAt: new Date(), updatedAt: new Date() });
  const s = await call('POST', `/api/admin/users/${p.owner}/suspend`, { token: p.staffToken, body: { reason: 'other', note: 'Spam ring' } });
  check(s.status === 200 && s.body.postsHeld === 1, 'suspend: done, one post held', s.body);
  check((await call('POST', '/api/auth/signin', { body: { email: 'owner@example.test', password: PASSWORD } })).status === 403, 'suspend: cannot sign in');
  check((await call('GET', '/api/auth/me', { token: p.ownerToken })).status === 401, 'suspend: old sign-in no longer works');
  check((await call('GET', '/api/v1/shows', { token: key.secret })).status === 403, 'suspend: API key refused');
  check((await call('GET', '/api/pod/checkpod01/feed.xml')).status === 410, 'suspend: feed 410');
  check((await SocialPost.findById(post.insertedId).lean())?.hold === 'suspended', 'suspend: scheduled post held');
  check(await until(() => outboxHas('account_suspended', 'owner@example.test')), 'suspend: owner emailed');
  const u = await call('POST', `/api/admin/users/${p.owner}/unsuspend`, { token: p.staffToken, body: { note: 'Appeal' } });
  check(u.status === 200 && u.body.postsReleased === 1, 'unsuspend: post released', u.body);
  const again = await call('POST', '/api/auth/signin', { body: { email: 'owner@example.test', password: PASSWORD } });
  check(again.status === 200, 'unsuspend: can sign in again', again.status);
  p.ownerToken = String((again.body.data as { accessToken?: string } | undefined)?.accessToken ?? '');
  check((await call('GET', '/api/v1/shows', { token: key.secret })).status === 200 && (await call('GET', '/api/pod/checkpod01/feed.xml')).status === 200, 'unsuspend: key and feed back');
  check((await SocialPost.findById(post.insertedId).lean())?.hold === undefined, 'unsuspend: hold lifted');
}

async function viewAs(p: People, w: Webinarish): Promise<void> {
  const started = await call('POST', `/api/admin/users/${p.owner}/view-as`, { token: p.staffToken, body: { note: 'Ticket 12' } });
  const setCookie = ([] as string[]).concat(started.headers['set-cookie'] ?? []).find((c) => c.startsWith('accessToken='));
  check(started.status === 200 && Boolean(setCookie), 'view as: started, cookie set', started.status);
  const cookie = (setCookie ?? '').split(';')[0];
  const me = await call('GET', '/api/auth/me', { cookie });
  check(me.status === 200 && (me.body.data as { user?: { email?: string } }).user?.email === 'owner@example.test', 'view as: reads as the person');
  const status = await call('GET', '/api/auth/view-as', { cookie });
  check((status.body.viewAs as { email?: string } | null)?.email === 'owner@example.test', 'view as: banner status');
  for (const [m, u] of [['POST', '/api/projects'], ['PATCH', `/api/projects/${new mongoose.Types.ObjectId()}`], ['DELETE', '/api/projects/x'], ['POST', '/api/auth/logout-everywhere'], ['POST', '/api/trust/reports']]) {
    const r = await call(m, u, { cookie, body: { name: 'x' } });
    check(r.status === 403 && r.body.code === 'view-as-read-only', `view as: ${m} ${u} refused`, r.status);
  }
  check((await call('GET', '/api/admin/me', { cookie })).status === 403, 'view as: no admin routes');
  check((await call('GET', '/api/admin/users', { cookie })).status === 403, 'view as: admin reads refused by the allowlist');
  await viewAsReads(call, cookie, await seedViewAsData(p.owner, w.sessionId));
  await viewAsHelpers(p.owner, () => fs.readdirSync(OUTBOX).length);
  const ended = await call('POST', '/api/auth/view-as/end', { cookie });
  check(ended.status === 200 && ended.body.ended === true, 'view as: ended');
  const { StaffAudit } = await import('../../../models/StaffAudit');
  check(Boolean(await StaffAudit.exists({ action: 'user.view-as', userId: p.owner })) && Boolean(await StaffAudit.exists({ action: 'user.view-as-end', userId: p.owner })), 'view as: start and end logged');
}

async function dmcaFlow(p: People, w: Webinarish): Promise<void> {
  const { DmcaCase } = await import('../../../models/DmcaCase');
  const notice = { name: 'Ada Claimant', address: '1 Rights Road, London', phone: '+44 20 7946 0000', email: 'ada@example.test', work: 'My film, 2025', urls: `https://app.cue.example/watch/${w.token}`, goodFaith: true, accurate: true, signature: 'Ada Claimant' };
  check((await call('POST', '/api/trust/dmca', { body: { ...notice, accurate: false } })).status === 400, 'dmca: incomplete notice 400');
  const filed = await call('POST', '/api/trust/dmca', { body: notice });
  check(filed.status === 201, 'dmca: filed', filed.body);
  const id = String(filed.body.reference);
  const c = await DmcaCase.findById(id).lean();
  check(String(c?.ownerId) === String(p.owner) && c?.targets[0]?.kind === 'webinar', 'dmca: resolved to the webinar and owner');
  const down = await call('POST', `/api/admin/dmca/${id}/takedown`, { token: p.staffToken, body: { note: 'Valid notice' } });
  check(down.status === 200 && (down.body.case as { strike?: boolean }).strike === true, 'dmca: taken down with a strike');
  check((await call('GET', `/api/webinars/watch/${w.token}`)).status === 410, 'dmca: watch page 410');
  check((await call('GET', `/api/trust/dmca/${id}`, { token: p.otherToken })).status === 404, 'dmca: someone else cannot see the case (404)');
  const mine = await call('GET', `/api/trust/dmca/${id}`, { token: p.ownerToken });
  check(mine.status === 200 && !JSON.stringify(mine.body).includes('Rights Road'), 'dmca: owner sees it, without the complainant address');
  const counter = { name: 'Owner Olu', address: '2 Main Street, Lagos', phone: '+234 1 000 0000', email: 'owner@example.test', explanation: 'I made this film myself.', mistake: true, consent: true, signature: 'Owner Olu' };
  check((await call('POST', `/api/trust/dmca/${id}/counter`, { token: p.otherToken, body: counter })).status === 404, 'dmca: only the owner can counter');
  const sent = await call('POST', `/api/trust/dmca/${id}/counter`, { token: p.ownerToken, body: counter });
  check(sent.status === 201 && typeof sent.body.restoreAfter === 'string', 'dmca: counter-notice sent', sent.body);
  check(await until(() => outboxHas('dmca_counter_notice', 'ada@example.test')), 'dmca: forwarded to the complainant');
  check((await call('POST', `/api/admin/dmca/${id}/restore`, { token: p.staffToken, body: { note: 'too early' } })).status === 409, 'dmca: no restore before the wait');
  const { restoreAfterCounter } = await import('../dmca');
  const later = await restoreAfterCounter(id, String(STAFF), 'No suit filed', new Date(Date.now() + 20 * 86_400_000));
  check(later.ok && later.case.status === 'restored' && !later.case.strike, 'dmca: restored after the wait, strike lifted');
  check((await call('GET', `/api/webinars/watch/${w.token}`)).status === 200, 'dmca: watch page back');
}

/** The rate-limit counts in the throwaway Redis, cleared between flows that each send a few notices. */
async function resetLimits(): Promise<void> {
  const Redis = (await import('ioredis')).default;
  const r = new Redis({ host: process.env.REDIS_HOST, port: Number(process.env.REDIS_PORT), lazyConnect: true });
  await r.connect();
  const keys = await r.keys('rl:*');
  if (keys.length) await r.del(...keys);
  await r.quit();
}

async function siblingRoutes(p: People): Promise<void> {
  const Webinar = (await import('../../../models/Webinar')).default;
  const Certificate = (await import('../../../models/Certificate')).default;
  const { takeDown } = await import('../takedown');
  const w = await webinar(p.owner);
  const publicId = String((await Webinar.findById(w.webinarId).lean())?.publicId);
  const code = 'CUE-ABCD-EFGH-JKMN';
  await Certificate.create({ webinarId: w.webinarId, sessionId: w.sessionId, userId: p.owner, registrantId: new mongoose.Types.ObjectId(), code, name: 'Viewer', event: 'Show', issuer: 'Owner', eventAt: Date.now(), minutes: 30, via: 'live', issuedAt: new Date() });
  check((await call('GET', `/api/webinars/public/${publicId}/event.ics`)).status === 200, 'siblings: registration calendar file before');
  check((await call('GET', `/api/webinars/watch/${w.token}/event.ics`)).status === 200, 'siblings: watch calendar file before');
  check((await call('GET', `/api/webinars/certificates/${code}`)).status === 200, 'siblings: certificate verifies before');
  await takeDown({ kind: 'webinar', id: w.webinarId, ownerId: p.owner, label: 'show' }, { by: String(STAFF), reason: 'spam' });
  const routes: Array<[string, string]> = [
    ['GET', `/api/webinars/public/${publicId}`], ['GET', `/api/webinars/public/${publicId}/event.ics`], ['POST', `/api/webinars/public/${publicId}/register`],
    ['POST', `/api/webinars/public/${publicId}/checkout/cs_test_${'a'.repeat(24)}`],
    ['GET', `/api/webinars/watch/${w.token}`], ['GET', `/api/webinars/watch/${w.token}/event.ics`], ['GET', `/api/webinars/watch/${w.token}/replay?json=1`],
    ['GET', `/api/webinars/watch/${w.token}/music`], ['GET', `/api/webinars/certificates/${code}`], ['GET', `/api/webinars/certificates/${code}/pdf`],
  ];
  for (const [m, u] of routes) {
    const r = await call(m, u, m === 'POST' ? { body: { name: 'x', email: 'x@example.test', consent: true, answers: {} } } : {});
    check(r.status === 410, `siblings: ${m} ${u.replace(w.token, '<token>')} 410 after takedown`, r.status);
  }
  for (const u of [`/api/webinars/watch/${w.token}/heartbeat`, `/api/webinars/watch/${w.token}/here`, `/api/webinars/watch/${w.token}/stage`]) {
    const r = await call('POST', u, { body: { kind: 'live', name: 'x' } });
    check(r.status === 404 || r.status === 410, `siblings: POST ${u.replace(w.token, '<token>')} refused after takedown`, r.status);
  }
}

async function multiOwner(p: People): Promise<void> {
  await resetLimits();
  const { DmcaCase } = await import('../../../models/DmcaCase');
  const a = await webinar(p.owner);
  const b = await webinar(p.other);
  const notice = { name: 'Bea Claimant', address: '3 Rights Road, London', phone: '+44 20 7946 0001', email: 'bea@example.test', work: `Two owners ${Date.now()}`, urls: `https://app.cue.example/watch/${a.token}\nhttps://app.cue.example/watch/${b.token}\nhttps://elsewhere.example/x`, goodFaith: true, accurate: true, signature: 'Bea Claimant' };
  const filed = await call('POST', '/api/trust/dmca', { body: notice });
  const ids = (filed.body.references ?? []) as string[];
  check(filed.status === 201 && ids.length === 2, 'multi-owner: one case per owner', filed.body);
  const [ca, cb] = await Promise.all(ids.map((id) => DmcaCase.findById(id).lean()));
  check(String(ca?.ownerId) === String(p.owner) && String(cb?.ownerId) === String(p.other), 'multi-owner: each case has its own owner');
  check(Boolean(ca?.targets.every((t) => t.kind === 'link' || String(t.ownerId) === String(p.owner))) && Boolean(cb?.targets.every((t) => String(t.ownerId) === String(p.other))), 'multi-owner: each case holds only its owner\'s items (plain link with the first)');
  check((await call('GET', `/api/trust/dmca/${ids[0]}`, { token: p.otherToken })).status === 404 && (await call('GET', `/api/trust/dmca/${ids[1]}`, { token: p.otherToken })).status === 200, 'multi-owner: each owner sees only their own case');
  await call('POST', `/api/admin/dmca/${ids[0]}/takedown`, { token: p.staffToken, body: { note: 'owner A only' } });
  check((await call('GET', `/api/webinars/watch/${a.token}`)).status === 410 && (await call('GET', `/api/webinars/watch/${b.token}`)).status === 200, 'multi-owner: a takedown touches only its owner\'s items');
  const down = await call('POST', `/api/admin/dmca/${ids[1]}/takedown`, { token: p.staffToken, body: { note: 'owner B' } });
  check(down.status === 200 && (down.body.case as { strike?: boolean }).strike === true, 'multi-owner: the second owner gets their own strike');
  check(await until(() => outboxHas('content_taken_down', 'other@example.test')), 'multi-owner: the second owner is emailed too');
  const counter = { name: 'Other Ora', address: '4 Side Street, Accra', phone: '+233 30 000 0000', email: 'other@example.test', explanation: 'My own recording, all rights mine.', mistake: true, consent: true, signature: 'Other Ora' };
  check((await call('POST', `/api/trust/dmca/${ids[0]}/counter`, { token: p.otherToken, body: counter })).status === 404, 'multi-owner: cannot counter another owner\'s case');
  check((await call('POST', `/api/trust/dmca/${ids[1]}/counter`, { token: p.otherToken, body: counter })).status === 201, 'multi-owner: can counter their own');
  await DmcaCase.updateMany({ _id: { $in: ids } }, { $set: { strike: false } });
}

async function staffNeverSuspended(p: People): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const { TrustReport } = await import('../../../models/TrustReport');
  const { suspendAccount } = await import('../suspension');
  await User.create({ _id: STAFF2, email: 'staff2@example.test', name: 'Staff Two', password: PASSWORD, provider: 'local', emailVerified: true });
  check((await suspendAccount(String(STAFF2), 'report', String(STAFF))).refused === 'staff', 'staff: suspendAccount refuses a staff target');
  check((await suspendAccount(String(p.owner), 'report', String(p.owner))).refused === 'self', 'staff: suspendAccount refuses the acting person');
  const w = await webinar(STAFF2);
  await call('POST', '/api/trust/reports', { body: { target: { kind: 'webinar', token: w.token }, reason: 'spam' } });
  const r = await TrustReport.findOne({ 'target.ownerId': STAFF2 }).lean();
  const s = await call('POST', `/api/admin/reports/${String(r?._id)}/action`, { token: p.staffToken, body: { action: 'suspend', note: 'try staff' } });
  check(s.status === 409 && !(await User.findById(STAFF2).lean())?.suspension?.at, 'staff: the report "suspend" refuses a staff account (409, for a person)', s.status);
  check((await TrustReport.findById(r?._id).lean())?.status === 'open', 'staff: the report stays open for manual handling');
  const { DmcaCase } = await import('../../../models/DmcaCase');
  const { actionNotice } = await import('../dmca');
  const link = { kind: 'link' as const, label: 'x', url: 'https://example.test' };
  for (let i = 0; i < 2; i++) await DmcaCase.create({ complainant: { name: 'A', email: 'a@example.test' }, work: 'w', urls: [], targets: [link], ownerId: STAFF2, ipHash: 'h', strike: true, status: 'actioned', actionedAt: new Date() });
  const third = await DmcaCase.create({ complainant: { name: 'A', email: 'a@example.test' }, work: 'w', urls: [], targets: [{ kind: 'webinar', id: w.webinarId, ownerId: STAFF2, label: 'show' }], ownerId: STAFF2, ipHash: 'h' });
  const done = await actionNotice(String(third._id), String(STAFF), 'third on staff');
  const { StaffAudit } = await import('../../../models/StaffAudit');
  check(done.ok && done.suspended === false && !(await User.findById(STAFF2).lean())?.suspension?.at, 'staff: the repeat-infringer rule never suspends staff');
  check(Boolean(await StaffAudit.exists({ action: 'account.suspend-manual', userId: STAFF2 })), 'staff: logged for manual handling');
}

async function repeatInfringer(p: People): Promise<void> {
  const { DmcaCase } = await import('../../../models/DmcaCase');
  const User = (await import('../../../models/User')).default;
  const { actionNotice } = await import('../dmca');
  const target = { kind: 'link' as const, label: 'x', url: 'https://example.test' };
  for (let i = 0; i < 2; i++) await DmcaCase.create({ complainant: { name: 'A', email: 'a@example.test' }, work: 'w', urls: [], targets: [target], ownerId: p.other, ipHash: 'h', strike: true, status: 'actioned', actionedAt: new Date() });
  const w = await webinar(p.other);
  const third = await DmcaCase.create({ complainant: { name: 'A', email: 'a@example.test' }, work: 'w', urls: [], targets: [{ kind: 'webinar', id: w.webinarId, ownerId: p.other, label: 'show' }], ownerId: p.other, ipHash: 'h' });
  const r = await actionNotice(String(third._id), String(STAFF), 'third');
  check(r.ok && r.suspended === true, 'repeat infringer: third strike suspends', r);
  check((await User.findById(p.other).lean())?.suspension?.reason === 'repeat-infringer', 'repeat infringer: reason recorded');
}

async function massAssignment(p: People): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const r = await call('POST', `/api/admin/users/${p.owner}/plan`, { token: p.staffToken, body: { mode: 'comp', plan: 'pro', days: 30, note: 'goodwill', emailVerified: false, suspension: { at: new Date() }, tokenVersion: 99, 'comp.by': String(p.other) } });
  const u = await User.findById(p.owner).lean();
  check(r.status === 200 && u?.comp?.plan === 'pro' && String(u.comp.by) === String(STAFF), 'plan: comp set by the staff member', r.body);
  check(u?.emailVerified === true && !u.suspension?.at && u.tokenVersion !== 99, 'plan: nothing else in the body is written');
  check((await call('POST', `/api/admin/users/${p.owner}/plan`, { token: p.staffToken, body: { mode: 'comp', plan: 'pro', days: 9999 } })).status === 400, 'plan: comp length capped');
  check((await call('POST', `/api/admin/users/${p.owner}/refund`, { token: p.staffToken, body: {} })).status === 503, 'refund: 503 without Stripe keys');
}

async function limiter(): Promise<void> {
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await call('POST', '/api/trust/reports', { body: { target: { kind: 'link', url: 'https://example.test/x' }, reason: 'spam' } })).status;
  check(last === 429, 'report limiter: past 10 an hour 429', last);
}

async function app(): Promise<Server> {
  const express = (await import('express')).default;
  const a = express();
  a.set('trust proxy', false);
  a.use(express.json());
  a.use((await import('cookie-parser')).default());
  a.use((await import('../../../middleware/viewAsGuard')).viewAsGuard);
  a.use('/api/auth', (await import('../../../routes/authRoutes')).default);
  a.use('/api/trust', (await import('../../../routes/trustRoutes')).default);
  a.use('/api/admin', (await import('../../../routes/adminRoutes')).default);
  a.use('/api/webinars', (await import('../../../routes/webinarRoutes')).default);
  a.use('/api/projects', (await import('../../../routes/projectRoutes')).default);
  a.use('/api/pod', (await import('../../../routes/podcastRoutes')).podcastFeedRouter);
  a.use('/api/v1', (await import('../../../routes/v1Routes')).default);
  await mountViewAsRoutes(a);
  port = await freePort();
  return new Promise((r) => { const s = a.listen(port, '127.0.0.1', () => r(s)); });
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await import('../../../startup/readOnlyGuard');
  await import('../../../startup/readOnlyPatches');
  process.env.MONGODB_URI = await openCheckDb('trust-admin');
  const server = await app();
  const social = await import('../../../queues/socialPublishQueue');
  try {
    const p = await people();
    await staffOnly(p);
    const w = await webinar(p.owner);
    await reportFlow(p, w);
    await reviewFlow(p);
    await suspension(p);
    await viewAs(p, w);
    await dmcaFlow(p, w);
    await siblingRoutes(p);
    await multiOwner(p);
    await staffNeverSuspended(p);
    await repeatInfringer(p);
    await massAssignment(p);
    await limiter();
  } catch (e) {
    check(false, 'crashed', (e as Error).stack);
  } finally {
    server.close();
    await social.socialPublishQueue.obliterate({ force: true }).catch(() => undefined);
    await social.socialPublishQueue.close().catch(() => undefined);
    await closeCheckDb();
    redis.kill();
    fs.rmSync(OUTBOX, { recursive: true, force: true });
  }
  finish();
}

void main();
