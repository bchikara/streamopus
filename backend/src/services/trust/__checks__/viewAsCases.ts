/**
 * "View as user" cases for trust-admin-db.check.ts (security review 2026-12-10):
 *   - every shared helper refuses inside a view-as request (native collection
 *     writes, queue adds, email, Stripe, outbound fetch, storage writes and
 *     upload links, socket emits) and works outside one;
 *   - every allowlisted read answers (no 403 from a refused side effect) and
 *     the whole database is byte-for-byte the same afterwards;
 *   - real GETs with side effects that are not on the allowlist answer 403
 *     and change nothing.
 * Not a check itself.
 */
import crypto from 'node:crypto';
import type { Express } from 'express';
import mongoose from 'mongoose';
import { check, type Answer } from '../../publicApi/__checks__/harness';

type Id = mongoose.Types.ObjectId;
type Call = (method: string, path: string, opts?: { cookie?: string; token?: string; body?: unknown }) => Promise<Answer>;

/** The routers behind the allowlist (utils/viewAsRoutes.ts), plus a few with GET side effects that stay refused. */
const MOUNTS: Array<[string, string, string?]> = [
  ['/api/user', 'userRoutes'], ['/api/workspaces', 'workspaceRoutes'], ['/api/sessions', 'sessionRoutes'], ['/api/series', 'seriesRoutes'],
  ['/api/recordings', 'recordingRoutes'], ['/api/library', 'libraryRoutes'], ['/api/usage', 'usageRoutes'], ['/api/billing', 'billingRoutes'],
  ['/api/payouts', 'payoutRoutes'], ['/api/notifications', 'notificationRoutes'], ['/api/onboarding', 'onboardingRoutes'],
  ['/api/analytics', 'analyticsRoutes'], ['/api/trash', 'trashRoutes'], ['/api/content-exports', 'contentExportRoutes'],
  ['/api/comments', 'commentRoutes'], ['/api/social', 'socialRoutes'], ['/api/engage', 'engageRoutes'], ['/api/edits', 'editRoutes'],
  ['/api/clips', 'clipRoutes'], ['/api/setups', 'setupRoutes'], ['/api/brands', 'brandRoutes'], ['/api/templates', 'templateRoutes'],
  ['/api/packs', 'packRoutes'], ['/api/caption-styles', 'captionStyleRoutes'], ['/api/assets', 'assetRoutes'], ['/api/edit-templates', 'editTemplateRoutes'],
  ['/api/podcasts', 'podcastRoutes', 'podcastRouter'], ['/api/meetings', 'meetingRoutes'], ['/api/developer', 'developerRoutes'],
  ['/api/connectors', 'connectorRoutes'], ['/api/crm', 'crmRoutes'], ['/api/alert-sources', 'alertSourceRoutes'],
  ['/api/ai-activity', 'aiActivityRoutes'], ['/api/ai-avatars', 'aiAvatarRoutes'],
  ['/api/voices/clones', 'voiceCloneRoutes'], ['/api/support', 'supportRoutes'], ['/api/email', 'emailRoutes'], ['/api/shares', 'shareRoutes'],
];

export async function mountViewAsRoutes(a: Express): Promise<void> {
  for (const [at, file, name] of MOUNTS) {
    const mod = (await import(`../../../routes/${file}`)) as Record<string, unknown>;
    a.use(at, (name ? mod[name] : mod.default) as Express);
  }
}

/** Expects `fn` to be refused inside a view: it throws the read-only error, or (a helper that swallows errors) the refusal is on record. */
async function refused(name: string, fn: () => unknown): Promise<void> {
  const { ReadOnlyError, readOnly } = await import('../../../startup/readOnlyGuard');
  const store = { viewAs: String(new mongoose.Types.ObjectId()), refused: [] as string[] };
  let err: unknown = null;
  try { await readOnly.run(store, async () => { await fn(); }); } catch (e) { err = e; }
  check(err instanceof ReadOnlyError || (err === null && store.refused.length > 0), `view as: ${name} refused`, err instanceof Error ? err.message : err);
}

async function storageAndSockets(): Promise<void> {
  const { S3Client, PutObjectCommand, DeleteObjectCommand, CopyObjectCommand, CreateMultipartUploadCommand } = await import('@aws-sdk/client-s3');
  const s3 = new S3Client({ region: 'auto', endpoint: 'http://127.0.0.1:9', credentials: { accessKeyId: 'x', secretAccessKey: 'x' }, maxAttempts: 1 });
  await refused('storage put', () => s3.send(new PutObjectCommand({ Bucket: 'b', Key: 'k', Body: 'x' })));
  await refused('storage delete', () => s3.send(new DeleteObjectCommand({ Bucket: 'b', Key: 'k' })));
  await refused('storage copy', () => s3.send(new CopyObjectCommand({ Bucket: 'b', Key: 'k', CopySource: 'b/j' })));
  await refused('storage multipart start', () => s3.send(new CreateMultipartUploadCommand({ Bucket: 'b', Key: 'k' })));
  const { getPresignedPartUrl, deleteObject, putBuffer } = await import('../../r2Service');
  await refused('storage upload link', () => getPresignedPartUrl('u', 1));
  await refused('r2 putBuffer', () => putBuffer('k', Buffer.from('x'), 'text/plain'));
  await refused('r2 deleteObject', () => deleteObject('k'));
  const { Server } = await import('socket.io');
  const io = new Server();
  await refused('socket emit to a room', () => io.to('user:x').emit('notifications-read', { unread: 0 }));
  await refused('socket emit to everyone', () => io.emit('x'));
  check(io.to('user:x').emit('x') === true, 'view as: socket emits work outside a view');
}

async function outbound(outboxFiles: () => number): Promise<void> {
  await refused('outbound fetch', () => fetch('http://127.0.0.1:9/'));
  const { stripeRequest } = await import('../../billing/stripeApi');
  const { stripeV2 } = await import('../../payments/stripeConnect');
  let reached = 0;
  const fake = async () => { reached++; return { ok: true, status: 200, json: async () => ({}) }; };
  await refused('Stripe v1 call', () => stripeRequest({ secretKey: 'sk_test_x', fetch: fake }, 'POST', '/v1/refunds', { charge: 'ch_x' }));
  await refused('Stripe v2 call', () => stripeV2({ secretKey: 'sk_test_x', fetch: fake, apiVersion: 'x' }, 'POST', '/v2/core/accounts', {}));
  check(reached === 0, 'view as: Stripe never reached', reached);
  const before = outboxFiles();
  const { sendEmail } = await import('../../emailService');
  await refused('email send', () => sendEmail({ kind: 'account_suspended', to: 'owner@example.test', subject: 'x', html: '<p>x</p>' } as Parameters<typeof sendEmail>[0]));
  check(outboxFiles() === before, 'view as: nothing written to the outbox');
  const { socialPublishQueue } = await import('../../../queues/socialPublishQueue');
  const jobs = await socialPublishQueue.count();
  await refused('queue add', () => socialPublishQueue.add({ postId: 'x', seq: 1 }));
  await refused('queue addBulk', () => socialPublishQueue.addBulk([{ data: { postId: 'x', seq: 1 } }]));
  check((await socialPublishQueue.count()) === jobs, 'view as: no job queued');
}

async function nativeWrites(owner: Id): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const col = User.collection;
  const raw = mongoose.connection.db!.collection('viewas_check_raw');
  await refused('native insertOne', () => raw.insertOne({ a: 1 }));
  await refused('native updateOne', () => col.updateOne({ _id: owner }, { $set: { name: 'Changed' } }));
  await refused('native updateMany', () => col.updateMany({}, { $set: { name: 'Changed' } }));
  await refused('native findOneAndUpdate', () => col.findOneAndUpdate({ _id: owner }, { $set: { name: 'Changed' } }));
  await refused('native replaceOne', () => col.replaceOne({ _id: owner }, { name: 'Changed' }));
  await refused('native deleteMany', () => col.deleteMany({ _id: owner }));
  await refused('native bulkWrite', () => col.bulkWrite([{ updateOne: { filter: { _id: owner }, update: { $set: { name: 'Changed' } } } }]));
  await refused('Mongoose updateOne', () => User.updateOne({ _id: owner }, { $set: { name: 'Changed' } }));
  await refused('Mongoose create', () => User.create({ email: 'new@example.test', name: 'New', provider: 'local' }));
  check((await User.findById(owner).lean())?.name === 'Owner Olu' && !(await raw.countDocuments()), 'view as: nothing written');
  await raw.insertOne({ a: 1 });
  check((await raw.countDocuments()) === 1, 'view as: native writes work outside a view');
  await raw.drop();
}

export async function viewAsHelpers(owner: Id, outboxFiles: () => number): Promise<void> {
  await nativeWrites(owner);
  await storageAndSockets();
  await outbound(outboxFiles);
}

/** Every collection's documents, hashed: any write anywhere changes it. */
export async function dbFingerprint(): Promise<string> {
  const db = mongoose.connection.db!;
  const h = crypto.createHash('sha256');
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort();
  for (const n of names) {
    h.update(n);
    for (const d of await db.collection(n).find({}).sort({ _id: 1 }).toArray()) h.update(JSON.stringify(d));
  }
  return h.digest('hex');
}

export interface Seeded { owner: Id; sessionId: Id; recordingId: Id; webinarSessionId: Id; unsubscribeToken: string }

/** Rows whose reads used to write as a side effect (session address, workspace, poster key, chapters, edit fingerprint). */
export async function seedViewAsData(owner: Id, webinarSessionId: Id): Promise<Seeded> {
  const Session = (await import('../../../models/Session')).default;
  const { default: Project, Recording } = await import('../../../models/Project');
  const sessionId = new mongoose.Types.ObjectId();
  const project = await Project.collection.insertOne({ name: 'View show', userId: owner, recordings: [], createdAt: new Date(), updatedAt: new Date() });
  await Session.collection.insertOne({ _id: sessionId, shareToken: String(sessionId), userId: owner, projectId: project.insertedId, name: 'No address yet', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'ended' });
  const rec = await Recording.collection.insertOne({ userId: owner, projectId: project.insertedId, sessionId, name: 'Take one', status: 'ready', thumbnail: 'uploads/thumbnails/take-one.jpg', tracks: [], createdAt: new Date(), updatedAt: new Date() });
  const db = mongoose.connection.db!;
  // Reads that used to write on first look: no personal workspace yet, a picture without a poster key,
  // a transcript without chapters, an edit without its fingerprint.
  await db.collection('workspaces').deleteMany({ personalOf: owner });
  await db.collection('transcripts').insertOne({ recordingId: rec.insertedId, words: [{ start: 0, end: 1, text: 'Hello' }, { start: 1, end: 2, text: 'there.' }], duration: 60, language: 'en', translations: [], createdAt: new Date() });
  await db.collection('edits').insertOne({ userId: owner, recordingId: rec.insertedId, name: 'Old edit', timeline: {}, rev: 1, createdAt: new Date(), updatedAt: new Date() });
  await db.collection('notifications').insertOne({ userId: owner, kind: 'comment_new', title: 'New comment', read: false, createdAt: new Date() });
  const { unsubscribeToken } = await import('../../email/unsubscribeToken');
  const token = unsubscribeToken(process.env.JWT_SECRET ?? '', { t: 'lifecycle', userId: String(owner), topic: 'tips' });
  return { owner, sessionId, recordingId: rec.insertedId, webinarSessionId, unsubscribeToken: token };
}

function allowlistedUrls(s: Seeded): string[] {
  const rid = String(s.recordingId);
  return [
    '/api/auth/me', '/api/auth/view-as', '/api/auth/sign-in-methods', '/api/assets', '/api/user/profile', '/api/workspaces', '/api/projects',
    '/api/sessions', `/api/sessions/${s.sessionId}`, `/api/sessions/${s.sessionId}/recap`, `/api/sessions/${s.sessionId}/roles`, '/api/series',
    `/api/recordings/${rid}/transcript`, `/api/recordings/${rid}/markers`, `/api/recordings/${rid}/chapters`, `/api/recordings/${rid}/metadata`, `/api/recordings/${rid}/repurpose`,
    '/api/library', `/api/library/${s.sessionId}`, '/api/usage', '/api/billing', '/api/billing/plans', '/api/payouts', '/api/payouts?fresh=1',
    '/api/notifications', '/api/notifications/settings', '/api/onboarding', '/api/analytics/preference', '/api/trash', '/api/content-exports',
    '/api/social/platforms', '/api/social/accounts', '/api/social/health', '/api/social/schedule', '/api/social/sources', '/api/social/posts',
    '/api/social/publisher', '/api/social/publisher/drafts', '/api/social/publisher/log', '/api/social/insights', '/api/social/insights/scoring',
    '/api/engage/status', '/api/engage/comments', '/api/engage/log', `/api/edits?recordingId=${rid}`, '/api/edits/all',
    `/api/clips?recordingId=${rid}`, '/api/clips/presets', `/api/clips/moments?recordingId=${rid}`, '/api/setups', '/api/brands', '/api/templates', '/api/packs',
    '/api/caption-styles', '/api/edit-templates', '/api/podcasts', '/api/meetings', `/api/webinars/session/${s.webinarSessionId}`,
    `/api/webinars/session/${s.webinarSessionId}/registrants`, `/api/webinars/session/${s.webinarSessionId}/analytics`,
    '/api/developer/keys', '/api/developer/webhooks', '/api/connectors', '/api/crm', '/api/alert-sources',
    '/api/ai-activity', '/api/ai-avatars', '/api/voices/clones', '/api/support/threads',
  ];
}

/** Real GETs that write, send or hand out a secret: refused, nothing changed. */
function refusedUrls(s: Seeded): string[] {
  return [
    `/api/webinars/session/${s.webinarSessionId}/registrants.csv`, `/api/email/unsubscribe/${s.unsubscribeToken}`,
    '/api/social/oauth/youtube/callback?code=x&state=y', '/api/connectors/oauth/linear/callback?code=x&state=y', '/api/user/export',
    `/api/sessions/${s.sessionId}/invite-links`, '/api/shares', '/api/connectors/linear/targets', `/api/content-exports/${s.sessionId}/parts/1`,
  ];
}

export async function viewAsReads(call: Call, cookie: string, s: Seeded): Promise<void> {
  const before = await dbFingerprint();
  for (const u of allowlistedUrls(s)) {
    const r = await call('GET', u, { cookie });
    check(r.status !== 403 && r.status < 500, `view as: GET ${u} reads (no refused side effect)`, { status: r.status, body: r.body });
  }
  for (const u of refusedUrls(s)) {
    const r = await call('GET', u, { cookie });
    check(r.status === 403 && r.body.code === 'view-as-read-only', `view as: GET ${u.split('?')[0]} not available`, r.status);
  }
  check((await call('POST', '/api/notifications/read', { cookie, body: { all: true } })).status === 403, 'view as: mark-as-read refused');
  check((await dbFingerprint()) === before, 'view as: the database is unchanged after every read');
  const Session = (await import('../../../models/Session')).default;
  check(!(await Session.findById(s.sessionId).lean())?.slug, 'view as: the session read did not give it an address');
  const db = mongoose.connection.db!;
  check(!(await db.collection('workspaces').countDocuments({ personalOf: s.owner })), 'view as: no personal workspace made by the reads');
  check(!(await db.collection('recordings').findOne({ _id: s.recordingId }))?.posterKey && !(await db.collection('chaptersets').countDocuments({ recordingId: s.recordingId })), 'view as: no poster key or chapter draft made by the reads');
}
