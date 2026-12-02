/**
 * Outgoing webhooks against a real Mongo, a throwaway Redis and a local
 * receiver: only owners and admins add endpoints; events are signed
 * (Cue-Signature verifies with the endpoint's secret, not another), sent once
 * per event and endpoint, only to the event's own workspace; a failing
 * receiver is retried with backoff until it answers; test sends have one
 * attempt; three days of failures turn an endpoint off; private, loopback,
 * link-local and rebinding addresses are refused before any connection and
 * redirects are never followed; a rolled secret replaces the old one; the
 * delivery log; a leaving admin's endpoints are turned off and a removed
 * workspace takes them. A team meeting's take, transcript, clips and posts
 * make no event at all, while show content in the same show still does.
 *
 *   run:   npx tsx src/services/webhooks/__checks__/webhooks-db.check.ts
 *   needs: a local mongod (a throwaway database, dropped at the end) and
 *          redis-server installed (a throwaway one on a free port).
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { check, finish, freePort, request, throwawayMongo, throwawayRedis, until } from '../../publicApi/__checks__/harness';

process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.SOCIAL_TOKEN_SECRET = 'check-only-social-token-secret-0123456789';
process.env.SOCIAL_QUEUE_PREFIX = `cue-hook-check-${process.pid}`;
process.env.WEBHOOK_ALLOW_PRIVATE = '1';
process.env.WEBHOOK_BACKOFF_SCALE = '0.0005';
process.env.EMAIL_MODE = 'outbox';
const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-hook-outbox-'));
process.env.EMAIL_OUTBOX_DIR = outbox;

type Id = mongoose.Types.ObjectId;
interface Hit { path: string; headers: http.IncomingHttpHeaders; body: string }
interface Ctx { owner: string; editor: string; admin: string; other: string; ws: Id; wsB: Id; rec: Id; recB: Id }

const hits: Hit[] = [];
const failuresLeft = new Map<string, number>();
let rx = 0;
let api = 0;

function receiver(): http.Server {
  return http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => {
      const path = req.url ?? '/';
      hits.push({ path, headers: req.headers, body: Buffer.concat(parts).toString('utf8') });
      if (path === '/redirect') { res.writeHead(302, { Location: '/landed' }); res.end(); return; }
      if (path === '/down') { res.writeHead(500); res.end('down'); return; }
      const left = failuresLeft.get(path) ?? 0;
      if (left > 0) { failuresLeft.set(path, left - 1); res.writeHead(503); res.end('busy'); return; }
      res.writeHead(200); res.end('ok');
    });
  });
}

const at = (path: string) => `http://127.0.0.1:${rx}${path}`;
const hitsOn = (path: string) => hits.filter((h) => h.path === path);
const statusOf = async (fn: () => Promise<unknown>): Promise<number> => fn().then(() => 200, (e: { status?: number }) => e.status ?? 500);

async function actor(userId: string) {
  const { currentWorkspace } = await import('../../workspaceAccess');
  const { ws, role } = await currentWorkspace(userId);
  return { userId, wsId: ws._id, role };
}

async function fixtures(): Promise<Ctx> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording } = await import('../../../models/Project');
  const mk = (tag: string) => User.create({ name: `${tag} Hook`, email: `${tag}.hook.${process.pid}@example.test`, provider: 'local', emailVerified: true });
  const [o, e, a, b] = await Promise.all([mk('owner'), mk('editor'), mk('admin'), mk('other')]);
  const ws = await Workspace.create({ name: 'Hooks', ownerId: o._id, members: [{ userId: o._id, role: 'owner' }, { userId: e._id, role: 'editor' }, { userId: a._id, role: 'admin' }] });
  const wsB = await Workspace.create({ name: 'Other', ownerId: b._id, members: [{ userId: b._id, role: 'owner' }] });
  await User.updateMany({ _id: { $in: [o._id, e._id, a._id] } }, { $set: { currentWorkspaceId: ws._id } });
  await User.updateOne({ _id: b._id }, { $set: { currentWorkspaceId: wsB._id } });
  const show = await Project.create({ userId: o._id, workspaceId: ws._id, name: 'Show' });
  const showB = await Project.create({ userId: b._id, workspaceId: wsB._id, name: 'Show B' });
  const rec = await Recording.create({ projectId: show._id, name: 'Take', duration: 60, status: 'ready' });
  const recB = await Recording.create({ projectId: showB._id, name: 'Take B', duration: 60, status: 'ready' });
  return { owner: String(o._id), editor: String(e._id), admin: String(a._id), other: String(b._id), ws: ws._id as Id, wsB: wsB._id as Id, rec: rec._id as Id, recB: recB._id as Id };
}

async function roles(ctx: Ctx): Promise<{ id: string; secret: string }> {
  const eps = await import('../../developer/webhookEndpoints');
  const all = ['recording.ready', 'transcript.ready', 'clips.ready', 'post.published', 'post.failed'];
  check(await statusOf(async () => eps.createEndpoint(await actor(ctx.editor), { url: at('/ok'), events: all })) === 403, 'roles: an editor cannot add an endpoint');
  check(await statusOf(async () => eps.listEndpoints(await actor(ctx.editor))) === 403, 'roles: nor list them');
  check(await statusOf(async () => eps.createEndpoint(await actor(ctx.owner), { url: at('/ok'), events: ['nope'] })) === 400, 'events must be known ones');
  const made = await eps.createEndpoint(await actor(ctx.owner), { url: at('/ok'), events: all, description: 'Zap' });
  check(/^whsec_[A-Za-z0-9_-]{43}$/.test(made.secret) && !JSON.stringify(made.endpoint).includes(made.secret), 'create: secret shown once, not in the endpoint view');
  check(await statusOf(async () => eps.updateEndpoint(await actor(ctx.other), made.endpoint.id, { enabled: false })) === 404, 'isolation: another workspace\'s owner cannot touch it (404)');
  return { id: made.endpoint.id, secret: made.secret };
}

async function signing(ctx: Ctx, ep: { id: string; secret: string }): Promise<void> {
  const { emitRecordingEvent } = await import('../emit');
  const { verifySignature } = await import('../../../utils/webhookRules');
  const { WebhookDelivery } = await import('../../../models/Webhook');
  await emitRecordingEvent('recording.ready', String(ctx.rec), 'ready');
  check(await until(async () => hitsOn('/ok').length === 1), 'deliver: recording.ready reaches the endpoint');
  const h = hitsOn('/ok')[0];
  const sig = String(h?.headers['cue-signature'] ?? '');
  check(verifySignature(h?.body ?? '', sig, ep.secret).ok, 'sign: Cue-Signature verifies with the endpoint secret', sig);
  check(!verifySignature(h?.body ?? '', sig, 'whsec_wrong').ok && !verifySignature(`${h?.body ?? ''} `, sig, ep.secret).ok, 'sign: another secret or a changed body fails');
  const body = JSON.parse(h?.body ?? '{}') as { id: string; type: string; workspace_id: string; data: { recording: { id: string } } };
  check(body.type === 'recording.ready' && body.workspace_id === String(ctx.ws) && body.data.recording.id === String(ctx.rec) && /^evt_/.test(body.id), 'payload: id, type, workspace, ids only', body);
  check(typeof h?.headers['cue-delivery'] === 'string', 'headers: the delivery id is sent');
  await emitRecordingEvent('recording.ready', String(ctx.rec), 'ready');
  await new Promise((r) => setTimeout(r, 300));
  check((await WebhookDelivery.countDocuments({ eventType: 'recording.ready' })) === 1 && hitsOn('/ok').length === 1, 'dedupe: the same event twice is delivered once');
  await emitRecordingEvent('recording.ready', String(ctx.recB), 'ready');
  await new Promise((r) => setTimeout(r, 300));
  check(hitsOn('/ok').length === 1, 'isolation: another workspace\'s events never reach this endpoint');
}

async function retries(ctx: Ctx, ep: { id: string }): Promise<void> {
  const eps = await import('../../developer/webhookEndpoints');
  const { emitRecordingEvent } = await import('../emit');
  const { WebhookDelivery } = await import('../../../models/Webhook');
  await eps.updateEndpoint(await actor(ctx.owner), ep.id, { url: at('/flaky') });
  failuresLeft.set('/flaky', 2);
  await emitRecordingEvent('transcript.ready', String(ctx.rec), 'v1');
  const done = await until(async () => (await WebhookDelivery.findOne({ eventType: 'transcript.ready' }).lean<{ status: string }>())?.status === 'succeeded', 15_000);
  const d = await WebhookDelivery.findOne({ eventType: 'transcript.ready' }).lean<{ attempts: Array<{ status: number }>; nextAttemptAt: Date | null }>();
  check(done && d?.attempts.map((a) => a.status).join() === '503,503,200' && !d.nextAttemptAt, 'retry: two failures, then delivered on the third attempt', d?.attempts);
  const log = await eps.listDeliveries(await actor(ctx.owner), ep.id);
  check(log[0]?.eventType === 'transcript.ready' && log[0].attempts.length === 3 && !JSON.stringify(log).includes('whsec_'), 'log: newest first with each attempt, no secret', log[0]);
}

async function testAndDisable(ctx: Ctx, ep: { id: string }): Promise<void> {
  const eps = await import('../../developer/webhookEndpoints');
  const { emitRecordingEvent } = await import('../emit');
  const { WebhookDelivery, WebhookEndpoint } = await import('../../../models/Webhook');
  await eps.updateEndpoint(await actor(ctx.owner), ep.id, { url: at('/down') });
  const t = await eps.sendTest(await actor(ctx.owner), ep.id);
  check(await until(async () => (await WebhookDelivery.findById(t.id).lean<{ status: string }>())?.status === 'failed'), 'test send: one attempt, failed when the endpoint answers 500');
  const afterTest = await WebhookEndpoint.findById(ep.id).lean<{ failingSince: Date | null }>();
  check(!afterTest?.failingSince, 'test send: does not count against the endpoint\'s health');
  await WebhookEndpoint.updateOne({ _id: ep.id }, { $set: { failingSince: new Date(Date.now() - 4 * 86_400_000) } });
  await emitRecordingEvent('clips.ready', String(ctx.rec), 'det-1', { clip_count: 3 });
  check(await until(async () => (await WebhookEndpoint.findById(ep.id).lean<{ enabled: boolean }>())?.enabled === false), 'disable: three days of failures turn the endpoint off');
  check(await until(async () => (await WebhookDelivery.findOne({ eventType: 'clips.ready' }).lean<{ status: string }>())?.status === 'failed'), 'disable: its waiting retry stops');
  const before = await WebhookDelivery.countDocuments({});
  await emitRecordingEvent('clips.ready', String(ctx.rec), 'det-2', { clip_count: 1 });
  check((await WebhookDelivery.countDocuments({})) === before, 'disable: a turned-off endpoint gets no new events');
  const on = await eps.updateEndpoint(await actor(ctx.owner), ep.id, { enabled: true, url: at('/ok') });
  check(on.enabled && !on.disabledReason && !on.failingSince, 'enable: turning it back on clears the failure clock');
}

/** The auto turn-off tells the workspace owners once (inbox + email, on by default), host only; off in their settings = inbox only. */
async function disabledNotice(ctx: Ctx, ep: { id: string; secret: string }): Promise<void> {
  const { readOutbox } = await import('../../emailOutbox');
  const { Notification } = await import('../../../models/Notification');
  const User = (await import('../../../models/User')).default;
  const { noticeEndpointDisabled } = await import('../disabledNotice');
  const { WebhookEndpoint } = await import('../../../models/Webhook');
  const ownerMail = `owner.hook.${process.pid}@example.test`;
  const mails = () => readOutbox(outbox, ownerMail).filter((m) => m.kind === 'notify_webhook_disabled');
  check(await until(async () => mails().length === 1), 'notice: the owner is emailed when Cue turns an endpoint off');
  const m = mails()[0];
  check(Boolean(m?.subject.includes('turned off a webhook endpoint')) && Boolean(m?.text?.includes(`127.0.0.1:${rx}`)) && !JSON.stringify(m).includes('/down') && !JSON.stringify(m).includes(ep.secret), 'notice: names the host, never the path or the secret', m?.subject);
  check(readOutbox(outbox).filter((x) => x.kind === 'notify_webhook_disabled' && x.to !== ownerMail).length === 0, 'notice: only the owners, not admins or editors');
  check((await Notification.countDocuments({ userId: new mongoose.Types.ObjectId(ctx.owner), kind: 'webhook_disabled' })) === 1, 'notice: one inbox line for the owner');
  // The endpoint was turned back on since (its failing clock cleared): replay the notice for the turn-off that happened.
  const line = await Notification.findOne({ userId: new mongoose.Types.ObjectId(ctx.owner), kind: 'webhook_disabled' }).lean<{ dedupeKey: string }>();
  const since = Number(line?.dedupeKey.split(':').pop());
  const found = await WebhookEndpoint.findById(ep.id).lean<{ _id: unknown; workspaceId: unknown; url: string }>();
  const row = found ? { ...found, failingSince: new Date(since) } : null;
  check(since > 0, 'notice: keyed by the endpoint and when it started failing', line?.dedupeKey);
  if (row) await noticeEndpointDisabled(row);
  await new Promise((r) => setTimeout(r, 200));
  check(mails().length === 1, 'notice: the same turn-off never emails twice');
  await User.updateOne({ _id: ctx.owner }, { $set: { 'notificationPrefs.emailOff': ['webhook_disabled'] } });
  if (row) await noticeEndpointDisabled({ ...row, failingSince: new Date(Date.now() - 86_400_000) });
  await new Promise((r) => setTimeout(r, 200));
  check(mails().length === 1 && (await Notification.countDocuments({ userId: new mongoose.Types.ObjectId(ctx.owner), kind: 'webhook_disabled' })) === 2, 'notice: turned off in notification settings = inbox line only, no email');
  await User.updateOne({ _id: ctx.owner }, { $unset: { 'notificationPrefs.emailOff': 1 } });
}

async function ssrf(ctx: Ctx, ep: { id: string }): Promise<void> {
  const { checkTarget, postSigned, DeliveryRefused, strictPolicy } = await import('../deliver');
  const { attemptDelivery } = await import('../attempt');
  const { WebhookDelivery } = await import('../../../models/Webhook');
  const { payloadOf } = await import('../emit');
  const lookupTo = (...addresses: string[]) => async () => addresses.map((address) => ({ address, family: address.includes(':') ? 6 as const : 4 as const }));
  const strict = (lookup: ReturnType<typeof lookupTo>) => ({ lookup, allowPrivate: false, timeoutMs: 2000 });
  const refused = async (url: string, lookup: ReturnType<typeof lookupTo>) => checkTarget(url, strict(lookup)).then(() => false, (e) => e instanceof DeliveryRefused);
  for (const [name, ip] of [['loopback', '127.0.0.1'], ['private', '10.1.2.3'], ['metadata (link-local)', '169.254.169.254'], ['IPv6 loopback', '::1'], ['carrier NAT', '100.64.0.1']]) {
    check(await refused('https://hooks.example.test/x', lookupTo(ip)), `ssrf: a name resolving to ${name} is refused`);
  }
  check(await refused('https://hooks.example.test/x', lookupTo('93.184.216.34', '10.0.0.5')), 'ssrf: one private answer among public ones refuses the name (rebinding)');
  check(await refused('https://127.0.0.1/x', lookupTo()), 'ssrf: a literal loopback address is refused');
  check(await refused(at('/ok'), lookupTo('127.0.0.1')), 'ssrf: plain http and other ports are refused in production rules');
  const before = hits.length;
  const sent = await postSigned(at('/ok'), '{}', {}, strict(lookupTo('127.0.0.1'))).then(() => true, () => false);
  check(!sent && hits.length === before, 'ssrf: nothing is sent to a refused address');
  const d = await WebhookDelivery.create({ endpointId: ep.id, workspaceId: ctx.ws, eventId: 'evt_ssrf', eventType: 'post.failed', payload: payloadOf('evt_ssrf', 'post.failed', ctx.ws, {}), purgeAt: new Date(Date.now() + 86_400_000) });
  const out = await attemptDelivery(String(d._id), 1, true, { policy: strictPolicy(false), now: Date.now });
  const row = await WebhookDelivery.findById(d._id).lean<{ attempts: Array<{ error?: string; status: number | null }> }>();
  check(out === 'failed' && row?.attempts[0]?.status === null && /https|private|local/.test(row.attempts[0].error ?? '') && hits.length === before, 'ssrf: a delivery under production rules to a local address is refused without connecting', row?.attempts);
  const live = { policy: { ...strictPolicy(true), timeoutMs: 2000 }, now: Date.now };
  const eps = await import('../../developer/webhookEndpoints');
  await eps.updateEndpoint(await actor(ctx.owner), ep.id, { url: at('/redirect') });
  const r = await WebhookDelivery.create({ endpointId: ep.id, workspaceId: ctx.ws, eventId: 'evt_redirect', eventType: 'post.failed', payload: '{}', purgeAt: new Date(Date.now() + 86_400_000) });
  await attemptDelivery(String(r._id), 1, true, live);
  check(hitsOn('/landed').length === 0 && (await WebhookDelivery.findById(r._id).lean<{ status: string }>())?.status === 'failed', 'ssrf: a redirect is a failed delivery, never followed');
  await eps.updateEndpoint(await actor(ctx.owner), ep.id, { url: at('/ok') });
}

async function rolling(ctx: Ctx, ep: { id: string; secret: string }): Promise<void> {
  const eps = await import('../../developer/webhookEndpoints');
  const { emitEvent } = await import('../emit');
  const { verifySignature } = await import('../../../utils/webhookRules');
  const rolled = await eps.rollSecret(await actor(ctx.owner), ep.id);
  const n = hitsOn('/ok').length;
  await emitEvent(ctx.ws, 'post.published', 'p1', { post: { id: 'p1' } });
  check(await until(async () => hitsOn('/ok').length === n + 1), 'roll: the next event is delivered');
  const h = hitsOn('/ok')[n];
  const sig = String(h?.headers['cue-signature'] ?? '');
  check(rolled.secret !== ep.secret && verifySignature(h?.body ?? '', sig, rolled.secret).ok && !verifySignature(h?.body ?? '', sig, ep.secret).ok, 'roll: signed with the new secret, the old one stops');
}

/** Resend: same delivery, same event id and body, one more attempt marked manual; owners only; SSRF rules hold; one at a time. */
async function resend(ctx: Ctx, ep: { id: string }): Promise<void> {
  const eps = await import('../../developer/webhookEndpoints');
  const { WebhookDelivery, WebhookEndpoint } = await import('../../../models/Webhook');
  const { verifySignature } = await import('../../../utils/webhookRules');
  const { open } = await import('../../../utils/secretBox');
  const { attemptDelivery, statusAfter } = await import('../attempt');
  const { strictPolicy } = await import('../deliver');
  const q = await import('../../../queues/webhookQueue');
  const d = await WebhookDelivery.findOne({ endpointId: ep.id, eventType: 'post.published' }).lean<{ _id: Id; eventId: string; payload: string; attempts: unknown[]; status: string }>();
  if (!d) { check(false, 'resend: fixture delivery missing'); return; }
  const log = await eps.listDeliveries(await actor(ctx.owner), ep.id);
  check(log.find((x) => x.id === String(d._id))?.payload === d.payload && JSON.parse(d.payload).id === d.eventId, 'log: each delivery shows the exact body sent');
  check(await statusOf(async () => eps.resendDelivery(await actor(ctx.editor), ep.id, String(d._id))) === 403, 'resend: an editor cannot resend');
  check(await statusOf(async () => eps.resendDelivery(await actor(ctx.other), ep.id, String(d._id))) === 404, 'resend: another workspace cannot (404)');
  const n = hitsOn('/ok').length;
  await eps.resendDelivery(await actor(ctx.owner), ep.id, String(d._id));
  check(await until(async () => hitsOn('/ok').length === n + 1), 'resend: the event is delivered again');
  const h = hitsOn('/ok')[n];
  const sealed = await WebhookEndpoint.findById(ep.id).select('+secretSealed').lean<{ secretSealed: string }>();
  const secret = sealed ? open(sealed.secretSealed, 'platform-tokens') : '';
  check(h?.body === d.payload && (JSON.parse(h?.body ?? '{}') as { id?: string }).id === d.eventId && h?.headers['cue-delivery'] === String(d._id), 'resend: same body, same event id, same delivery id (receivers dedupe it)');
  check(verifySignature(h?.body ?? '', String(h?.headers['cue-signature'] ?? ''), secret).ok, 'resend: signed afresh with the current secret');
  const after = await WebhookDelivery.findById(d._id).lean<{ attempts: Array<{ manual?: boolean }>; status: string }>();
  check(after?.attempts.length === d.attempts.length + 1 && after.attempts[after.attempts.length - 1].manual === true && after.status === 'succeeded' && (await WebhookDelivery.countDocuments({ eventId: d.eventId, endpointId: ep.id })) === 1, 'resend: one more attempt on the same row, marked manual; no new delivery');
  await q.webhookQueue.pause(true);
  await eps.resendDelivery(await actor(ctx.owner), ep.id, String(d._id));
  check(await statusOf(async () => eps.resendDelivery(await actor(ctx.owner), ep.id, String(d._id))) === 409, 'resend: a second click while one is waiting is refused');
  await q.webhookQueue.resume(true);
  check(await until(async () => hitsOn('/ok').length === n + 2), 'resend: the waiting one goes out once');
  await new Promise((r) => setTimeout(r, 300));
  check(hitsOn('/ok').length === n + 2, 'resend: and only once');
  const before = hits.length;
  const refused = await attemptDelivery(String(d._id), 9, true, { policy: strictPolicy(false), now: Date.now }, true);
  check(refused === 'failed' && hits.length === before, 'resend: production SSRF rules refuse a local address without connecting');
  check(statusAfter('succeeded', false, true, true) === 'succeeded' && statusAfter('retrying', false, true, true) === 'retrying' && statusAfter('failed', true, true, true) === 'succeeded' && statusAfter('failed', false, true, true) === 'failed', 'resend: a failed resend never undoes a success or ends a waiting retry chain; a good one marks it delivered');
}

/**
 * Redis lost: deliveries Mongo says are pending or retrying, with no job,
 * are queued again at boot (once), each at its own time; ones with a live
 * job, finished ones and test sends already done are left alone.
 */
async function bootRecovery(ctx: Ctx, ep: { id: string }): Promise<void> {
  const { WebhookDelivery } = await import('../../../models/Webhook');
  const { payloadOf } = await import('../emit');
  const q = await import('../../../queues/webhookQueue');
  const mk = (eventId: string, extra: Record<string, unknown>) => WebhookDelivery.create({
    endpointId: ep.id, workspaceId: ctx.ws, eventId, eventType: 'post.failed', payload: payloadOf(eventId, 'post.failed', ctx.ws, { n: eventId }), purgeAt: new Date(Date.now() + 86_400_000), ...extra,
  });
  check(q.nextTurn({ status: 'retrying', test: false, attempts: [{}, { manual: true }, {}], nextAttemptAt: new Date(10_000) }, 4_000).attempt === 3 && q.nextTurn({ status: 'retrying', test: false, attempts: [{}], nextAttemptAt: new Date(10_000) }, 4_000).delayMs === 6_000, 'boot: the next automatic attempt (resends not counted) at its own time');
  await q.webhookQueue.pause(true);
  const lostPending = await mk('evt_boot_pending', {});
  const lostRetry = await mk('evt_boot_retry', { status: 'retrying', attempts: [{ at: new Date(), status: 503, durationMs: 5 }], nextAttemptAt: new Date(Date.now() + 3600_000) });
  const live = await mk('evt_boot_live', {});
  await q.enqueueDelivery(String(live._id));
  const done = await mk('evt_boot_done', { status: 'succeeded' });
  await q.webhookQueue.obliterate({ force: true });
  await q.enqueueDelivery(String(live._id));
  const first = await q.recoverWebhookDeliveries();
  const again = await q.recoverWebhookDeliveries();
  const waiting = await q.webhookQueue.getJob(`${String(lostRetry._id)}:2`);
  const delay = Number((waiting?.opts as { delay?: number } | undefined)?.delay ?? 0);
  check(first === 2 && again === 0, 'boot: the two lost deliveries are queued again, once; the one with a live job and the delivered one are not', { first, again });
  check(Boolean(await q.webhookQueue.getJob(`${String(lostPending._id)}:1`)) && delay > 3500_000 && delay <= 3600_000, 'boot: a pending one gets attempt 1 now, a retrying one its next attempt at its own time', { delay });
  check(!(await q.webhookQueue.getJob(`${String(done._id)}:1`)), 'boot: a delivered one is not queued');
  await q.webhookQueue.resume(true);
  const n = hitsOn('/ok').length;
  check(await until(async () => (await WebhookDelivery.findById(lostPending._id).lean<{ status: string }>())?.status === 'succeeded'), 'boot: the re-queued pending delivery goes out');
  await new Promise((r) => setTimeout(r, 300));
  check(hitsOn('/ok').length === n + 2, 'boot: the live one and the recovered one each go out once (the retrying one waits for its time)', hitsOn('/ok').length - n);
}

/** No webhook carries meeting content: recording/transcript/clips events for a meeting take and post events for a post of its clip make nothing. */
async function meetings(ctx: Ctx): Promise<void> {
  const { emitRecordingEvent, emitPostEvent } = await import('../emit');
  const { WebhookDelivery } = await import('../../../models/Webhook');
  const { Project, Recording } = await import('../../../models/Project');
  const Session = (await import('../../../models/Session')).default;
  const { Clip } = await import('../../../models/Clip');
  const owner = new mongoose.Types.ObjectId(ctx.owner);
  const show = await Project.create({ userId: owner, workspaceId: ctx.ws, name: 'Show with a meeting' });
  const meeting = new mongoose.Types.ObjectId();
  await Session.collection.insertOne({ _id: meeting, userId: owner, projectId: show._id, name: 'Standup', kind: 'meeting', status: 'ended', createdAt: new Date() });
  const rec = await Recording.create({ projectId: show._id, sessionId: meeting, name: 'Standup take', duration: 60, status: 'ready' });
  const clip = await Clip.create({
    recordingId: rec._id, projectId: show._id, userId: owner, startSec: 0, endSec: 30, transcript: 'OPTED-OUT-LINE', title: 'Standup clip', score: 90,
    signals: { paceRatio: 1, hookCount: 0, questionCount: 0, meanConfidence: 0.9, durationSec: 30 }, reasons: [], detectorVersion: 'hook-check', status: 'ready',
  });
  const plain = await Recording.create({ projectId: show._id, name: 'Show take', duration: 60, status: 'ready' });
  const before = await WebhookDelivery.countDocuments({});
  const n = hitsOn('/ok').length;
  await emitRecordingEvent('recording.ready', String(rec._id), 'ready');
  await emitRecordingEvent('transcript.ready', String(rec._id), 'v1');
  await emitRecordingEvent('clips.ready', String(rec._id), 'det-m', { clip_count: 1 });
  const source = { kind: 'clip', id: clip._id };
  await emitPostEvent({ workspaceId: ctx.ws, recordingId: rec._id, source }, 'post.published', 'meeting-post', { post: { id: 'meeting-post' } });
  await emitPostEvent({ workspaceId: ctx.ws, source }, 'post.failed', 'meeting-old-post', { post: { id: 'meeting-old-post' } });
  await new Promise((r) => setTimeout(r, 300));
  const meetingRows = await WebhookDelivery.countDocuments({ payload: { $regex: `${String(rec._id)}|meeting-post|meeting-old-post` } });
  check((await WebhookDelivery.countDocuments({})) === before && meetingRows === 0 && hitsOn('/ok').length === n, 'meetings: no recording, transcript, clips or post event for a meeting take or its clip', { made: (await WebhookDelivery.countDocuments({})) - before });
  await emitRecordingEvent('recording.ready', String(plain._id), 'ready');
  await emitPostEvent({ workspaceId: ctx.ws, recordingId: plain._id, source: { kind: 'clip', id: new mongoose.Types.ObjectId() } }, 'post.published', 'show-post', { post: { id: 'show-post' } });
  check(await until(async () => hitsOn('/ok').length === n + 2), 'meetings: show takes and posts in the same show still send their events');
  check(hits.every((h) => !h.body.includes(String(rec._id)) && !h.body.includes('OPTED-OUT-LINE') && !h.body.includes('Standup')), 'meetings: no delivered body names the meeting take or its words');
}

async function overApi(ctx: Ctx): Promise<void> {
  const { createKey } = await import('../../developer/apiKeys');
  const key = (await createKey(ctx.owner, { name: 'hooks', scopes: ['webhooks:manage'] })).secret;
  const made = await request(api, 'POST', '/api/v1/webhook_endpoints', { headers: { Authorization: `Bearer ${key}` }, body: { url: at('/api'), events: ['post.failed'] } });
  check(made.status === 201 && String(made.body.secret).startsWith('whsec_'), 'api: an owner\'s key adds an endpoint and gets its secret once', made.body);
  const list = await request(api, 'GET', '/api/v1/webhook_endpoints', { headers: { Authorization: `Bearer ${key}` } });
  check(list.status === 200 && !JSON.stringify(list.body).includes('whsec_'), 'api: the list never shows secrets');
  const del = await request(api, 'DELETE', `/api/v1/webhook_endpoints/${String(made.body.id)}`, { headers: { Authorization: `Bearer ${key}` } });
  check(del.status === 200 && del.body.deleted === true, 'api: and removes it');
}

/** The workspace log: endpoint added, removed, secret rolled, turned off by Cue (once); host only, never a secret or the path. */
async function activityLog(ctx: Ctx, ep: { secret: string }): Promise<void> {
  const { Activity } = await import('../../../models/Activity');
  const count = (action: string) => Activity.countDocuments({ workspaceId: ctx.ws, action });
  check(await until(async () => (await count('webhook.deleted')) >= 1), 'activity: a removed endpoint is logged');
  check((await count('webhook.created')) >= 2 && (await count('webhook.secret_rolled')) === 1, 'activity: added endpoints and the rolled secret are logged', { created: await count('webhook.created') });
  const off = await Activity.find({ workspaceId: ctx.ws, action: 'webhook.disabled' }).lean<Array<{ actorId: unknown; actorName?: string; target: { name: string } }>>();
  check(off.length === 1 && off[0].actorId === null && off[0].actorName === 'Cue', 'activity: the auto turn-off is logged once, by Cue', off);
  const lines = JSON.stringify(await Activity.find({ workspaceId: ctx.ws, action: /^webhook\./ }).lean());
  check(!lines.includes('whsec_') && !lines.includes(ep.secret.slice(6)) && !lines.includes('/ok') && !lines.includes('/down') && lines.includes(`127.0.0.1:${rx}`), 'activity: endpoint lines name the host only, never a secret or the path');
  const { listActivity } = await import('../../activity');
  const { parseActivityQuery } = await import('../../../utils/activityRules');
  const as = async (userId: string, managesPeople: boolean) => JSON.stringify((await listActivity({ workspaceId: ctx.ws }, parseActivityQuery({ type: 'developer' }), { userId, managesPeople })).entries);
  const plain = await as(ctx.editor, false);
  check(plain.includes('an endpoint') && !plain.includes('127.0.0.1') && !plain.includes('recording.ready'), 'activity: a plain member sees webhook lines without host or events', plain.slice(0, 300));
  const owner = await as(ctx.owner, true);
  check(owner.includes(`127.0.0.1:${rx}`) && owner.includes('recording.ready'), 'activity: an owner sees the host and events');
}

async function privacy(ctx: Ctx): Promise<void> {
  const eps = await import('../../developer/webhookEndpoints');
  const { removeMember } = await import('../../workspaceMembers');
  const { deleteDeveloperOfWorkspaces } = await import('../../developer/privacy');
  const { WebhookDelivery, WebhookEndpoint } = await import('../../../models/Webhook');
  const { SECTIONS } = await import('../../accountExportSections');
  const mine = await eps.createEndpoint(await actor(ctx.admin), { url: at('/admin'), events: ['post.failed'] });
  const rows: unknown[] = [];
  const section = SECTIONS.find((s) => s.name === 'webhookEndpoints');
  const it = section ? await section.rows({ uid: new mongoose.Types.ObjectId(ctx.admin), projectIds: [], recordingIds: [], transcriptIds: [], sessionIds: [] }) : [];
  for await (const r of it as AsyncIterable<unknown>) rows.push(r);
  check(rows.length === 1 && !JSON.stringify(rows).includes('secretSealed'), 'export: their endpoints without the secret');
  await removeMember(String(ctx.ws), ctx.owner, ctx.admin);
  const after = await WebhookEndpoint.findById(mine.endpoint.id).lean<{ enabled: boolean; disabledReason: string }>();
  check(after?.enabled === false && /left the workspace/.test(after.disabledReason), 'privacy: a removed admin\'s endpoints are turned off', after);
  await deleteDeveloperOfWorkspaces([ctx.ws]);
  check((await WebhookEndpoint.countDocuments({ workspaceId: ctx.ws })) === 0 && (await WebhookDelivery.countDocuments({ workspaceId: ctx.ws })) === 0, 'privacy: a removed workspace takes its endpoints and delivery log');
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  throwawayMongo('hooks');
  await mongoose.connect(process.env.MONGODB_URI ?? '');
  rx = await freePort();
  const rxServer = receiver().listen(rx, '127.0.0.1');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use('/api/v1', (await import('../../../routes/v1Routes')).default);
  api = await freePort();
  const apiServer = app.listen(api, '127.0.0.1');
  const q = await import('../../../queues/webhookQueue');
  try {
    const { WebhookDelivery } = await import('../../../models/Webhook');
    await WebhookDelivery.init();
    const ctx = await fixtures();
    const ep = await roles(ctx);
    await signing(ctx, ep);
    await retries(ctx, ep);
    await testAndDisable(ctx, ep);
    await disabledNotice(ctx, ep);
    await ssrf(ctx, ep);
    await rolling(ctx, ep);
    await resend(ctx, ep);
    await bootRecovery(ctx, ep);
    await meetings(ctx);
    await overApi(ctx);
    await activityLog(ctx, ep);
    await privacy(ctx);
  } catch (e) {
    check(false, 'crashed', (e as Error).stack);
  } finally {
    rxServer.close();
    apiServer.close();
    await q.webhookQueue.obliterate({ force: true }).catch(() => undefined);
    await q.webhookQueue.close().catch(() => undefined);
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect();
    redis.kill();
    fs.rmSync(outbox, { recursive: true, force: true });
  }
  finish();
}

void main();
