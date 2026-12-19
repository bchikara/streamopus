/**
 * The public API (/api/v1) against a real Mongo and Redis, over HTTP: keys
 * only see their own workspace (every object type, by id and by list
 * filter), scopes and read-only keys are enforced, revoked / expired /
 * orphaned / malformed keys and sign-in tokens are refused, the per-key rate
 * limit answers 429 with standard headers, cursor pages never repeat, a
 * scheduled post from a clip goes through the composer's checks exactly once
 * per Idempotency-Key, the last use keeps the country only, and keys go with
 * a removed member, workspace or account. Team meetings are never exposed:
 * a meeting's session, recording, files, transcript (an opted-out line
 * included), clip and posts are not listed, not found by a filter, 404 by id
 * and cannot be posted from, while show content still is.
 *
 *   run:   npx tsx src/services/publicApi/__checks__/public-api-db.check.ts
 *   needs: a local mongod (a throwaway database, dropped at the end) and
 *          redis-server installed (a throwaway one on a free port).
 */
import type { Server } from 'node:http';
import mongoose from 'mongoose';
import { check, finish, freePort, request, throwawayRedis, until, type Answer } from './harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.SOCIAL_TOKEN_SECRET = 'check-only-social-token-secret-0123456789';
process.env.YOUTUBE_CLIENT_ID = 'check-client';
process.env.YOUTUBE_CLIENT_SECRET = 'check-secret';
process.env.SOCIAL_QUEUE_PREFIX = `cue-api-check-${process.pid}`;
process.env.API_RATE_PER_MIN = '40';
process.env.R2_ENDPOINT = 'https://r2.example.test';
process.env.R2_ACCESS_KEY_ID = 'check';
process.env.R2_SECRET_ACCESS_KEY = 'check';
process.env.EMAIL_MODE = 'outbox';
process.env.ANTHROPIC_API_KEY = '';
process.env.WEBHOOK_ALLOW_PRIVATE = '1';

type Id = mongoose.Types.ObjectId;
interface Side { owner: string; ws: Id; show: Id; session: Id; rec: Id; bare: Id; clip: Id; acc: string; post: Id }
interface Ctx { a: Side; b: Side; viewer: string; editor: string; port: number }

let port = 0;
const call = (key: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> =>
  request(port, method, `/api/v1${path}`, { headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers }, body });

const ALL = ['shows:read', 'sessions:read', 'recordings:read', 'transcripts:read', 'clips:read', 'posts:read', 'posts:write', 'webhooks:manage'];

async function newKey(userId: string, scopes: string[], extra: Record<string, unknown> = {}): Promise<{ id: string; secret: string }> {
  const { createKey } = await import('../../developer/apiKeys');
  const made = await createKey(userId, { name: `k${Math.random()}`, scopes, ...extra });
  return { id: made.key.id, secret: made.secret };
}

async function side(tag: string, owner: Id, members: Array<{ userId: Id; role: string }>): Promise<Side> {
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording } = await import('../../../models/Project');
  const Session = (await import('../../../models/Session')).default;
  const { Track } = await import('../../../models/Track');
  const { Transcript } = await import('../../../models/Transcript');
  const { Clip } = await import('../../../models/Clip');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { SocialPost } = await import('../../../models/SocialPost');
  const User = (await import('../../../models/User')).default;
  const { seal } = await import('../../../utils/secretBox');
  const ws = await Workspace.create({ name: `Team ${tag}`, ownerId: owner, members: [{ userId: owner, role: 'owner', joinedAt: new Date() }, ...members.map((m) => ({ ...m, joinedAt: new Date() }))] });
  await User.updateMany({ _id: { $in: [owner, ...members.map((m) => m.userId)] } }, { $set: { currentWorkspaceId: ws._id } });
  const show = await Project.create({ userId: owner, workspaceId: ws._id, name: `Show ${tag}` });
  const session = new mongoose.Types.ObjectId();
  await Session.collection.insertOne({ _id: session, userId: owner, projectId: show._id, name: `Session ${tag}`, status: 'ended', shareToken: `tok-${tag}-${process.pid}`, invitees: [{ email: `guest-${tag}@example.test`, role: 'guest' }], createdAt: new Date() });
  const rec = await Recording.create({ projectId: show._id, sessionId: session, name: `Take ${tag}`, duration: 600, status: 'ready' });
  const bare = await Recording.create({ projectId: show._id, name: `Bare ${tag}`, duration: 60, status: 'ready' });
  await Track.collection.insertOne({ recordingId: rec._id, sourceType: 'camera', sourceName: 'Camera', type: 'video', format: 'mp4', size: 1000, duration: 600, status: 'ready', s3Key: `uploads/check/${tag}.mp4`, createdAt: new Date() });
  await Transcript.create({ recordingId: rec._id, language: 'en', words: [{ start: 0, end: 1, text: 'hello', speaker: 'S1' }], fullText: `hello ${tag}`, duration: 600, translations: [], speakers: [{ id: 'S1', name: 'Sam' }], generatedAt: new Date() });
  const clip = await Clip.create({
    recordingId: rec._id, projectId: show._id, userId: owner, startSec: 10, endSec: 40, transcript: `clip ${tag}`, title: `Clip ${tag}`, score: 77,
    signals: { paceRatio: 1.2, hookCount: 1, questionCount: 0, meanConfidence: 0.9, durationSec: 30 }, reasons: ['a strong hook'], detectorVersion: 'api-check',
    status: 'ready', s3Key: `clips/check/${tag}.mp4`, size: 2_000_000, aspectRatio: '9:16',
  });
  const acc = await SocialAccount.create({
    workspaceId: ws._id, userId: owner, platform: 'youtube', externalId: `UC-api-${tag}-${process.pid}`, name: `Channel ${tag}`,
    accessSealed: seal('fake-access', 'platform-tokens'), refreshSealed: seal('fake-refresh', 'platform-tokens'), expiresAt: new Date(Date.now() + 3600_000),
    scopes: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'],
  });
  const post = new mongoose.Types.ObjectId();
  await SocialPost.collection.insertOne({
    _id: post, workspaceId: ws._id, userId: owner, accountId: acc._id, platform: 'youtube', accountName: acc.name, projectId: show._id,
    source: { kind: 'clip', id: clip._id, name: `Clip ${tag}` }, youtube: { title: `Posted ${tag}` }, status: 'published', progress: 1, notes: [], attempts: 1, jobSeq: 1, quotaUnits: 0,
    url: `https://youtu.be/${tag}`, sessionSealed: 'sealed-secret', metrics: { failures: 0, latest: { views: 12 }, lastAt: new Date() }, createdAt: new Date(), updatedAt: new Date(),
  });
  return { owner: String(owner), ws: ws._id as Id, show: show._id as Id, session, rec: rec._id as Id, bare: bare._id as Id, clip: clip._id as Id, acc: String(acc._id), post };
}

async function fixtures(): Promise<Ctx> {
  const User = (await import('../../../models/User')).default;
  const { SocialPost } = await import('../../../models/SocialPost');
  await SocialPost.init();
  const mk = (tag: string) => User.create({ name: `${tag} Api`, email: `${tag}.api.${process.pid}@example.test`, provider: 'local', emailVerified: true });
  const [o, v, e, b] = await Promise.all([mk('owner'), mk('viewer'), mk('editor'), mk('other')]);
  const a = await side('A', o._id as Id, [{ userId: v._id as Id, role: 'viewer' }, { userId: e._id as Id, role: 'editor' }]);
  const bSide = await side('B', b._id as Id, []);
  return { a, b: bSide, viewer: String(v._id), editor: String(e._id), port };
}

const ids = (r: Answer): string[] => ((r.body.data as Array<{ id: string }>) ?? []).map((x) => x.id);

async function isolation(ctx: Ctx): Promise<void> {
  const key = (await newKey(ctx.a.owner, ALL)).secret;
  const other = { show: ctx.b.show, session: ctx.b.session, rec: ctx.b.rec, clip: ctx.b.clip, post: ctx.b.post };
  const lists: Array<[string, string]> = [['/shows', String(ctx.a.show)], ['/sessions', String(ctx.a.session)], ['/recordings', String(ctx.a.rec)], ['/clips', String(ctx.a.clip)], ['/posts', String(ctx.a.post)]];
  for (const [path, own] of lists) {
    const r = await call(key, 'GET', path);
    const text = JSON.stringify(r.body);
    const leaked = Object.values(other).some((id) => text.includes(String(id))) || text.includes(String(ctx.b.show));
    check(r.status === 200 && ids(r).includes(own) && !leaked, `isolation: ${path} lists this workspace only`, { status: r.status, body: r.body });
  }
  const byId: Array<[string, Id]> = [['/shows/', other.show], ['/sessions/', other.session], ['/recordings/', other.rec], ['/clips/', other.clip], ['/posts/', other.post]];
  for (const [path, id] of byId) {
    const r = await call(key, 'GET', `${path}${String(id)}`);
    check(r.status === 404 && r.body.error?.code === 'not_found', `isolation: another workspace's ${path.slice(1, -2)} is 404, like a missing one`, r);
  }
  check((await call(key, 'GET', `/recordings/${String(other.rec)}/files`)).status === 404, 'isolation: another workspace\'s download links are 404');
  check((await call(key, 'GET', `/recordings/${String(other.rec)}/transcript`)).status === 404, 'isolation: another workspace\'s transcript is 404');
  const filtered = await call(key, 'GET', `/recordings?show_id=${String(ctx.b.show)}`);
  check(filtered.status === 200 && ids(filtered).length === 0, 'isolation: filtering by another workspace\'s show finds nothing', filtered.body);
  const clipsOfB = await call(key, 'GET', `/clips?recording_id=${String(ctx.b.rec)}`);
  check(clipsOfB.status === 200 && ids(clipsOfB).length === 0, 'isolation: clips of another workspace\'s recording are not listed');
  const session = await call(key, 'GET', `/sessions/${String(ctx.a.session)}`);
  const text = JSON.stringify(session.body);
  check(session.status === 200 && !text.includes('tok-A') && !text.includes('guest-A@'), 'sessions never carry the join token or invitee emails', session.body);
  const post = await call(key, 'GET', `/posts/${String(ctx.a.post)}`);
  check(post.status === 200 && !JSON.stringify(post.body).includes('sealed-secret') && (post.body.results as { views?: number })?.views === 12, 'posts: status and results, never the sealed upload session', post.body);
  const files = await call(key, 'GET', `/recordings/${String(ctx.a.rec)}/files`);
  const f = (files.body.data as Array<{ url: string; url_expires_at: string }>)?.[0];
  check(files.status === 200 && typeof f?.url === 'string' && /X-Amz-Expires=3600/.test(f.url) && !('s3Key' in (f as object)), 'files: signed links for one hour, no storage key field', files.body);
  const tr = await call(key, 'GET', `/recordings/${String(ctx.a.rec)}/transcript`);
  check(tr.status === 200 && tr.body.text === 'hello A' && (tr.body.speakers as Array<{ name: string }>)[0].name === 'Sam', 'transcript: words and speaker names', tr.body);
  check((await call(key, 'GET', `/recordings/${String(ctx.a.bare)}/transcript`)).body.error?.code === 'transcript_not_ready', 'transcript: not ready yet says so');
  const clip = await call(key, 'GET', `/clips/${String(ctx.a.clip)}`);
  check(clip.status === 200 && clip.body.score === 77 && clip.body.score_source === 'detector', 'clips: the rank score with its source', clip.body);
  const me = await call(key, 'GET', '/me');
  check(me.status === 200 && (me.body.workspace as { id: string }).id === String(ctx.a.ws), '/me names the key\'s workspace');
  const bKey = (await newKey(ctx.b.owner, ['shows:read'])).secret;
  check((await call(bKey, 'GET', `/shows/${String(ctx.a.show)}`)).status === 404, 'isolation: the other way round too');
}

interface MeetingSide { session: Id; rec: Id; clip: Id; post: Id; oldPost: Id }
const OPTED_OUT = 'OPTED-OUT-LINE-never-leaves';

/** A team meeting in workspace A's show: a take, its file, a transcript with an opted-out speaker's line, a clip and two posts of it. */
async function meetingSide(ctx: Ctx): Promise<MeetingSide> {
  const { Recording } = await import('../../../models/Project');
  const Session = (await import('../../../models/Session')).default;
  const { Track } = await import('../../../models/Track');
  const { Transcript } = await import('../../../models/Transcript');
  const { Clip } = await import('../../../models/Clip');
  const { SocialPost } = await import('../../../models/SocialPost');
  const owner = new mongoose.Types.ObjectId(ctx.a.owner);
  const session = new mongoose.Types.ObjectId();
  await Session.collection.insertOne({ _id: session, userId: owner, projectId: ctx.a.show, name: 'Board meeting', kind: 'meeting', status: 'ended', createdAt: new Date() });
  const rec = await Recording.create({ projectId: ctx.a.show, sessionId: session, name: 'Board meeting take', duration: 900, status: 'ready' });
  await Track.collection.insertOne({ recordingId: rec._id, sourceType: 'camera', sourceName: 'Camera', type: 'video', format: 'mp4', size: 1000, duration: 900, status: 'ready', s3Key: 'uploads/check/meeting.mp4', createdAt: new Date() });
  await Transcript.create({
    recordingId: rec._id, language: 'en', fullText: `agenda ${OPTED_OUT}`, duration: 900, translations: [], speakers: [{ id: 'S1', name: 'Host' }, { id: 'S2', name: 'Opted Out' }], generatedAt: new Date(),
    words: [{ start: 0, end: 1, text: 'agenda', speaker: 'S1' }, { start: 1, end: 2, text: OPTED_OUT, speaker: 'S2' }],
  });
  const clip = await Clip.create({
    recordingId: rec._id, projectId: ctx.a.show, userId: owner, startSec: 1, endSec: 31, transcript: OPTED_OUT, title: 'Meeting clip', score: 99,
    signals: { paceRatio: 1, hookCount: 1, questionCount: 0, meanConfidence: 0.9, durationSec: 30 }, reasons: [], detectorVersion: 'api-check',
    status: 'ready', s3Key: 'clips/check/meeting.mp4', size: 2_000_000, aspectRatio: '9:16',
  });
  const mkPost = async (withTake: boolean) => {
    const id = new mongoose.Types.ObjectId();
    await SocialPost.collection.insertOne({
      _id: id, workspaceId: ctx.a.ws, userId: owner, accountId: new mongoose.Types.ObjectId(ctx.a.acc), platform: 'youtube', accountName: 'Channel A', projectId: ctx.a.show,
      ...(withTake ? { recordingId: rec._id } : {}), source: { kind: 'clip', id: clip._id, name: 'Meeting clip' }, youtube: { title: 'Meeting post' }, status: 'published', progress: 1,
      notes: [], attempts: 1, jobSeq: 1, quotaUnits: 0, url: `https://youtu.be/meeting-${String(withTake)}`, createdAt: new Date(), updatedAt: new Date(),
    });
    return id;
  };
  return { session, rec: rec._id as Id, clip: clip._id as Id, post: await mkPost(true), oldPost: await mkPost(false) };
}

async function meetings(ctx: Ctx): Promise<void> {
  const m = await meetingSide(ctx);
  const key = (await newKey(ctx.a.owner, ALL)).secret;
  const secret = [String(m.session), String(m.rec), String(m.clip), String(m.post), String(m.oldPost), OPTED_OUT, 'Board meeting', 'Meeting clip', 'Meeting post'];
  const leaks = (r: Answer): string[] => secret.filter((x) => JSON.stringify(r.body).includes(x));
  const lists: Array<[string, string]> = [
    ['/sessions', String(ctx.a.session)], [`/sessions?show_id=${String(ctx.a.show)}`, String(ctx.a.session)],
    ['/recordings', String(ctx.a.rec)], [`/recordings?show_id=${String(ctx.a.show)}`, String(ctx.a.rec)],
    ['/clips', String(ctx.a.clip)], ['/posts', String(ctx.a.post)], ['/posts?status=published', String(ctx.a.post)],
  ];
  for (const [path, own] of lists) {
    const r = await call(key, 'GET', path);
    check(r.status === 200 && ids(r).includes(own) && leaks(r).length === 0, `meetings: ${path} lists show content and nothing of the meeting`, { status: r.status, leaks: leaks(r) });
  }
  const filters = [`/recordings?session_id=${String(m.session)}`, `/clips?recording_id=${String(m.rec)}`, `/posts?clip_id=${String(m.clip)}`];
  for (const path of filters) {
    const r = await call(key, 'GET', path);
    check(r.status === 200 && ids(r).length === 0 && leaks(r).length === 0, `meetings: filtering ${path.split('?')[0]} by the meeting finds nothing`, r.body);
  }
  const byId = [`/sessions/${String(m.session)}`, `/recordings/${String(m.rec)}`, `/recordings/${String(m.rec)}/files`, `/recordings/${String(m.rec)}/transcript`, `/clips/${String(m.clip)}`, `/posts/${String(m.post)}`, `/posts/${String(m.oldPost)}`];
  for (const path of byId) {
    const r = await call(key, 'GET', path);
    check(r.status === 404 && r.body.error?.code === 'not_found' && leaks(r).length === 0, `meetings: ${path.replace(/[0-9a-f]{24}/, ':id')} is 404 not_found, like a missing one`, r.body);
  }
  const at = new Date(Date.now() + 86_400_000).toISOString();
  const post = await call(key, 'POST', '/posts', { clip_id: String(m.clip), account_id: ctx.a.acc, when: 'at', scheduled_at: at, fields: { title: 'Leak', description: '', madeForKids: false, privacy: 'private' } }, { 'Idempotency-Key': 'meeting-1' });
  check(post.status === 404 && post.body.error?.code === 'not_found', 'meetings: a clip from a meeting cannot be posted (404)', post.body);
  const own = await call(key, 'GET', `/recordings/${String(ctx.a.rec)}/transcript`);
  const clip = await call(key, 'GET', `/clips/${String(ctx.a.clip)}`);
  const ownPost = await call(key, 'GET', `/posts/${String(ctx.a.post)}`);
  check(own.status === 200 && clip.status === 200 && ownPost.status === 200, 'meetings: show transcripts, clips and posts still read by id', [own.status, clip.status, ownPost.status]);
}

async function auth(ctx: Ctx): Promise<void> {
  const { ApiKey } = await import('../../../models/ApiKey');
  const { revokeKey } = await import('../../developer/apiKeys');
  check((await call(null, 'GET', '/shows')).body.error?.code === 'missing_api_key', 'auth: no key, 401 missing_api_key');
  check((await call('eyJhbGciOiJIUzI1NiJ9.e30.sig', 'GET', '/shows')).status === 401, 'auth: an app sign-in token is refused');
  check((await call(null, 'GET', '/shows', undefined, { Cookie: 'accessToken=eyJhbGciOiJIUzI1NiJ9.e30.sig' })).status === 401, 'auth: the sign-in cookie is ignored');
  check((await call(`cue_live_${'A'.repeat(43)}`, 'GET', '/shows')).body.error?.code === 'invalid_api_key', 'auth: an unknown key is refused');
  const k = await newKey(ctx.a.owner, ['shows:read']);
  check((await call(k.secret, 'GET', '/shows')).status === 200, 'auth: a fresh key works');
  await revokeKey(ctx.a.owner, k.id);
  check((await call(k.secret, 'GET', '/shows')).body.error?.code === 'revoked_api_key', 'auth: a revoked key stops at once');
  const x = await newKey(ctx.a.owner, ['shows:read']);
  await ApiKey.updateOne({ _id: x.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  check((await call(x.secret, 'GET', '/shows')).body.error?.code === 'expired_api_key', 'auth: an expired key is refused');
  const stored = await ApiKey.findById(x.id).select('+hash').lean<Record<string, unknown>>();
  check(stored !== null && !JSON.stringify(stored).includes(x.secret.slice(9)), 'storage: the key itself is never stored');
}

async function scopes(ctx: Ctx): Promise<void> {
  const { Workspace } = await import('../../../models/Workspace');
  const showsOnly = (await newKey(ctx.a.owner, ['shows:read'])).secret;
  const r = await call(showsOnly, 'GET', '/recordings');
  check(r.status === 403 && r.body.error?.code === 'missing_scope', 'scope: shows:read cannot list recordings', r.body);
  check((await call(showsOnly, 'GET', '/webhook_endpoints')).status === 403, 'scope: nor manage webhooks');
  const status = async (fn: () => Promise<unknown>) => fn().then(() => 200, (e: { status?: number }) => e.status ?? 500);
  check(await status(() => newKey(ctx.viewer, ['posts:write'])) === 403, 'roles: a viewer cannot make a write key');
  check(await status(() => newKey(ctx.editor, ['webhooks:manage'])) === 403, 'roles: an editor cannot make a webhooks key');
  check(await status(() => newKey(ctx.editor, ['shows:read'], { kind: 'workspace' })) === 403, 'roles: an editor cannot make a workspace key');
  const viewerKey = (await newKey(ctx.viewer, ['posts:read', 'clips:read'])).secret;
  check((await call(viewerKey, 'GET', '/posts')).status === 200, 'roles: a viewer key reads');
  const writer = (await newKey(ctx.editor, ['posts:write', 'clips:read'])).secret;
  await Workspace.updateOne({ _id: ctx.a.ws, 'members.userId': new mongoose.Types.ObjectId(ctx.editor) }, { $set: { 'members.$.role': 'viewer' } });
  const demoted = await call(writer, 'POST', '/posts', { clip_id: String(ctx.a.clip) }, { 'Idempotency-Key': 'demoted-1' });
  check(demoted.status === 403 && demoted.body.error?.code === 'read_only_key', 'roles: a maker demoted to viewer makes their key read-only at once', demoted.body);
  await Workspace.updateOne({ _id: ctx.a.ws, 'members.userId': new mongoose.Types.ObjectId(ctx.editor) }, { $set: { 'members.$.role': 'editor' } });
}

async function limits(ctx: Ctx): Promise<void> {
  const key = (await newKey(ctx.a.owner, ['shows:read'])).secret;
  let last: Answer | null = null;
  for (let i = 0; i < 40; i++) last = await call(key, 'GET', '/me');
  check(last?.status === 200 && last.headers['ratelimit-limit'] === '40' && last.headers['ratelimit-remaining'] === '0', 'rate: RateLimit-Limit and -Remaining on each answer', last?.headers);
  const over = await call(key, 'GET', '/me');
  check(over.status === 429 && over.body.error?.code === 'rate_limited' && Number(over.headers['retry-after']) > 0, 'rate: the 41st request in a minute is 429 with Retry-After', { s: over.status, h: over.headers['retry-after'] });
  const fresh = (await newKey(ctx.a.owner, ['shows:read'])).secret;
  check((await call(fresh, 'GET', '/me')).status === 200, 'rate: limits are per key');
}

async function paging(ctx: Ctx): Promise<void> {
  const { Project } = await import('../../../models/Project');
  for (let i = 0; i < 5; i++) await Project.create({ userId: new mongoose.Types.ObjectId(ctx.a.owner), workspaceId: ctx.a.ws, name: `Extra ${i}` });
  const key = (await newKey(ctx.a.owner, ['shows:read'])).secret;
  const seen: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const r: Answer = await call(key, 'GET', `/shows?limit=2${cursor ? `&starting_after=${cursor}` : ''}`);
    seen.push(...ids(r));
    cursor = r.body.has_more ? String(r.body.next_cursor) : null;
    pages++;
  } while (cursor && pages < 10);
  check(seen.length === 6 && new Set(seen).size === 6 && pages === 3, 'pages: 6 shows in 3 pages of 2, none repeated', { seen: seen.length, pages });
  check((await call(key, 'GET', '/shows?starting_after=bad')).body.error?.code === 'invalid_cursor', 'pages: a made-up cursor is 400');
  check((await call(key, 'GET', '/shows?limit=0')).status === 400, 'pages: limit must be 1-100');
}

async function posting(ctx: Ctx): Promise<void> {
  const { SocialPost } = await import('../../../models/SocialPost');
  const key = (await newKey(ctx.a.owner, ['posts:write', 'posts:read'])).secret;
  const at = new Date(Date.now() + 86_400_000).toISOString();
  const body = { clip_id: String(ctx.a.clip), account_id: ctx.a.acc, when: 'at', scheduled_at: at, fields: { title: 'From the API', description: '', madeForKids: false, privacy: 'private' } };
  check((await call(key, 'POST', '/posts', body)).body.error?.code === 'idempotency_key_required', 'post: an Idempotency-Key is required');
  check((await call(key, 'POST', '/posts', { ...body, when: 'now' }, { 'Idempotency-Key': 'now-1' })).status === 400, 'post: never instantly, only scheduled');
  const first = await call(key, 'POST', '/posts', body, { 'Idempotency-Key': 'post-1' });
  check(first.status === 201 && first.body.status === 'scheduled' && first.body.title === 'From the API', 'post: scheduled through the composer rules', first.body);
  const again = await call(key, 'POST', '/posts', body, { 'Idempotency-Key': 'post-1' });
  check(again.status === 201 && again.body.id === first.body.id && again.headers['idempotent-replayed'] === 'true', 'post: the same key returns the same post', again.body);
  const changed = await call(key, 'POST', '/posts', { ...body, fields: { ...body.fields, title: 'Other' } }, { 'Idempotency-Key': 'post-1' });
  check(changed.status === 422 && changed.body.error?.code === 'idempotency_key_reused', 'post: the same key with another request is refused', changed.body);
  check((await SocialPost.countDocuments({ workspaceId: ctx.a.ws, 'youtube.title': 'From the API' })) === 1, 'post: exactly one post made');
  const bad = await call(key, 'POST', '/posts', { ...body, fields: { ...body.fields, title: 'x'.repeat(101) } }, { 'Idempotency-Key': 'post-2' });
  check(bad.status === 400, 'post: the platform adapter checks the fields (title over 100)', bad.body);
  const otherClip = await call(key, 'POST', '/posts', { ...body, clip_id: String(ctx.b.clip) }, { 'Idempotency-Key': 'post-3' });
  check(otherClip.status === 404, 'post: a clip of another workspace is 404', otherClip.body);
  const otherAcc = await call(key, 'POST', '/posts', { ...body, account_id: ctx.b.acc }, { 'Idempotency-Key': 'post-4' });
  check(otherAcc.status === 404, 'post: an account of another workspace is 404', otherAcc.body);
  const readOnly = (await newKey(ctx.a.owner, ['posts:read'])).secret;
  check((await call(readOnly, 'POST', '/posts', body, { 'Idempotency-Key': 'post-5' })).body.error?.code === 'missing_scope', 'post: posts:read cannot post');
}

/** An Idempotency-Key replay of a webhook endpoint create never returns or stores the signing secret. */
async function secretReplay(ctx: Ctx): Promise<void> {
  const { ApiIdempotency } = await import('../../../models/ApiKey');
  const { holdsSecret } = await import('../../../utils/idempotencyRedact');
  const key = (await newKey(ctx.a.owner, ['webhooks:manage'])).secret;
  const body = { url: 'http://127.0.0.1:1/hook', events: ['recording.ready'] };
  const first = await call(key, 'POST', '/webhook_endpoints', body, { 'Idempotency-Key': 'hook-1' });
  const secret = String(first.body.secret ?? '');
  check(first.status === 201 && /^whsec_/.test(secret) && first.body.secret_shown === true, 'secret replay: the first answer carries the secret once', first.body);
  const again = await call(key, 'POST', '/webhook_endpoints', body, { 'Idempotency-Key': 'hook-1' });
  check(again.status === 201 && again.headers['idempotent-replayed'] === 'true' && again.body.id === first.body.id, 'secret replay: the same key returns the same endpoint', again.body);
  check(again.body.secret === null && again.body.secret_shown === false && typeof again.body.secret_note === 'string' && !JSON.stringify(again.body).includes(secret.slice(6)), 'secret replay: the replay never carries the secret', again.body);
  const raw = await ApiIdempotency.collection.find({ idemKey: 'hook-1' }).toArray();
  const text = JSON.stringify(raw);
  check(raw.length === 1 && !text.includes(secret.slice(6)) && !holdsSecret(text), 'secret replay: the stored record holds no secret (raw Mongo doc)', text.slice(0, 400));
  const ttl = (await ApiIdempotency.collection.indexes()).find((i) => i.key && 'expiresAt' in i.key);
  const left = raw[0] ? new Date(raw[0].expiresAt as Date).getTime() - Date.now() : 0;
  check(ttl?.expireAfterSeconds === 0 && left > 23.9 * 3600_000 && left <= 24 * 3600_000, 'secret replay: replay records expire after 24 hours (TTL index)', { ttl, left });
  const { leftOutCollections } = await import('../../backupPolicy');
  check(leftOutCollections().includes(ApiIdempotency.collection.collectionName), 'secret replay: replay records are left out of backups');
}

/** Roll: maker only, the old key stops at once, the new one keeps name and permissions; key lines in the log hold no key material. */
async function rollingKeys(ctx: Ctx): Promise<void> {
  const { rollKey, revokeKey } = await import('../../developer/apiKeys');
  const { Activity } = await import('../../../models/Activity');
  const status = async (fn: () => Promise<unknown>) => fn().then(() => 200, (e: { status?: number }) => e.status ?? 500);
  const k = await newKey(ctx.editor, ['shows:read', 'posts:read'], { name: 'Roll me' });
  check(await status(() => rollKey(ctx.a.owner, k.id)) === 403, 'roll: an owner cannot roll someone else\'s key (it acts as its maker)');
  check(await status(() => rollKey(ctx.b.owner, k.id)) === 404, 'roll: another workspace cannot see it (404)');
  const rolled = await rollKey(ctx.editor, k.id);
  check(rolled.secret !== k.secret && rolled.key.name === 'Roll me' && rolled.key.scopes.join() === 'shows:read,posts:read' && rolled.replaced === k.id, 'roll: a new key, same name and permissions', rolled.key);
  check((await call(k.secret, 'GET', '/shows')).body.error?.code === 'revoked_api_key' && (await call(rolled.secret, 'GET', '/shows')).status === 200, 'roll: the old key stops at once, the new one works');
  check(await status(() => rollKey(ctx.editor, k.id)) === 409, 'roll: a revoked key cannot be rolled');
  await revokeKey(ctx.editor, rolled.key.id);
  const ok = async () => (await Activity.countDocuments({ workspaceId: ctx.a.ws, action: { $in: ['api_key.created', 'api_key.rolled', 'api_key.revoked'] } })) >= 3;
  check(await until(ok), 'activity: key made, rolled and revoked are logged');
  const lines = JSON.stringify(await Activity.find({ workspaceId: ctx.a.ws, action: /^api_key\./ }).lean());
  const material = [k.secret, rolled.secret].flatMap((x) => [x, x.slice(9), x.slice(0, 13)]);
  check(!lines.includes('cue_live_') && material.every((m) => !lines.includes(m)), 'activity: key lines carry the name and permissions only, never the key or its prefix');
  const { listActivity } = await import('../../activity');
  const { parseActivityQuery } = await import('../../../utils/activityRules');
  const as = async (userId: string, managesPeople: boolean) => JSON.stringify((await listActivity({ workspaceId: ctx.a.ws }, parseActivityQuery({ type: 'developer' }), { userId, managesPeople })).entries);
  const plain = (JSON.parse(await as(ctx.viewer, false)) as Array<{ action: string; actor: { id: string }; target: { name: string }; detail?: string }>).filter((e) => e.action.startsWith('api_key.') && e.actor.id !== ctx.viewer);
  check(plain.length > 0 && plain.every((e) => e.target.name === 'an API key' && e.detail === undefined), 'activity: a plain member cannot see another member\'s key name or permissions (read through the log API)', plain.filter((e) => e.target.name !== 'an API key' || e.detail !== undefined));
  const own = await as(ctx.editor, false);
  check(own.includes('Roll me') && own.includes('shows:read'), 'activity: the key\'s maker sees their own key lines');
  const owner = await as(ctx.a.owner, true);
  check(owner.includes('Roll me') && owner.includes('personal key: shows:read, posts:read'), 'activity: an owner sees every key line in full');
}

/** Sudo mode on Settings > Developer, enforced by the server over HTTP: password, fresh sign-in, the 10-minute pass, OAuth-only accounts. */
async function sudoMode(ctx: Ctx): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const { generateAccessToken } = await import('../../../utils/jwt');
  const owner = await User.findById(ctx.a.owner).select('+password');
  if (!owner) { check(false, 'sudo: fixture owner missing'); return; }
  owner.password = 'Correct-horse-battery-9';
  await owner.save();
  const viewer = await User.findById(ctx.viewer);
  const token = (u: typeof owner, minutesAgo: number) => generateAccessToken(u, new Date(Date.now() - minutesAgo * 60_000));
  const dev = (tok: string, method: string, path: string, body: unknown, extra = '') =>
    request(port, method, `/api/developer${path}`, { headers: { Cookie: `accessToken=${tok}${extra}` }, body });
  const keyBody = { name: 'Sudo key', scopes: ['shows:read'], expiresInDays: 30 };
  const stale = token(owner, 120);
  const ask = await dev(stale, 'POST', '/keys', keyBody);
  check(ask.status === 403 && ask.body.reauth === 'password-needed' && ask.body.code === 'reauth', 'sudo: making a key with an old sign-in asks for the password', ask.body);
  const wrong = await dev(stale, 'POST', '/keys', { ...keyBody, password: 'nope' });
  check(wrong.status === 403 && wrong.body.reauth === 'password', 'sudo: a wrong password is refused', wrong.body);
  const right = await dev(stale, 'POST', '/keys', { ...keyBody, password: 'Correct-horse-battery-9' });
  const setCookie = String(right.headers['set-cookie'] ?? '');
  const pass = /cue_sudo=([^;]+)/.exec(setCookie)?.[1] ?? '';
  check(right.status === 201 && typeof right.body.secret === 'string' && Boolean(pass) && /Path=\/api\/developer/.test(setCookie) && /HttpOnly/i.test(setCookie), 'sudo: the right password makes the key and sets a 10-minute pass on /api/developer only', { s: right.status, setCookie });
  const again = await dev(stale, 'POST', '/keys', keyBody, `; cue_sudo=${pass}`);
  check(again.status === 201, 'sudo: within the pass, no second ask', again.body);
  const rolled = await dev(stale, 'POST', `/keys/${String((right.body.key as { id: string }).id)}/roll`, {});
  check(rolled.status === 403 && rolled.body.reauth === 'password-needed', 'sudo: rolling a key needs it too');
  const hook = await dev(stale, 'POST', '/webhooks', { url: 'http://127.0.0.1:1/sudo', events: ['post.failed'] });
  check(hook.status === 403 && hook.body.reauth === 'password-needed', 'sudo: adding a webhook endpoint (its secret) needs it too');
  const fresh = await dev(token(owner, 2), 'POST', '/webhooks', { url: 'http://127.0.0.1:1/sudo', events: ['post.failed'] });
  check(fresh.status === 201 && /^whsec_/.test(String(fresh.body.secret)), 'sudo: a sign-in within 10 minutes passes without a password', fresh.body);
  const rollSecret = await dev(stale, 'POST', `/webhooks/${String((fresh.body.endpoint as { id: string }).id)}/roll-secret`, {});
  check(rollSecret.status === 403, 'sudo: a new signing secret needs it too');
  if (viewer) {
    const vPass = `; cue_sudo=${pass}`;
    const stolen = await dev(token(viewer, 120), 'POST', '/keys', keyBody, vPass);
    check(stolen.status === 403 && stolen.body.reauth === 'recent-sign-in', 'sudo: another account\'s pass does not work; an account without a password is asked to sign in again', stolen.body);
    const typed = await dev(token(viewer, 120), 'POST', '/keys', { ...keyBody, password: 'anything' });
    check(typed.status === 403 && typed.body.reauth === 'recent-sign-in', 'sudo: an account without a password cannot pass by typing one');
    check((await dev(token(viewer, 3), 'POST', '/keys', keyBody)).status === 201, 'sudo: an account without a password passes after a fresh sign-in');
  }
  const { ApiKey } = await import('../../../models/ApiKey');
  check(!JSON.stringify(await ApiKey.find({ name: 'Sudo key' }).lean()).includes('Correct-horse'), 'sudo: the password never reaches what is stored');
}

async function audit(ctx: Ctx): Promise<void> {
  const { ApiKey } = await import('../../../models/ApiKey');
  const { listKeys } = await import('../../developer/apiKeys');
  const k = await newKey(ctx.a.owner, ['shows:read']);
  await call(k.secret, 'GET', '/me', undefined, { 'CF-IPCountry': 'de' });
  // The key's last use is written after the answer (middleware/apiKeyAuth.ts touch, not awaited): wait for that write.
  await until(async () => Boolean((await ApiKey.findById(k.id).select('lastUsedAt').lean<{ lastUsedAt?: Date | null }>())?.lastUsedAt), 5000);
  const row = await ApiKey.findById(k.id).lean<Record<string, unknown>>();
  check(row?.lastUsedCountry === 'DE' && row.lastUsedAt instanceof Date && !JSON.stringify(row).includes('127.0.0.1'), 'audit: last use and country, never the address', row);
  const mine = await listKeys(ctx.viewer);
  check(mine.keys.every((x) => x.mine), 'list: a viewer sees only their own keys');
  const all = await listKeys(ctx.a.owner);
  check(all.keys.some((x) => !x.mine) && !JSON.stringify(all).includes(k.secret) && !JSON.stringify(all).includes('"hash"'), 'list: owners see every key, never a key or hash');
}

async function privacy(ctx: Ctx): Promise<void> {
  const { removeMember } = await import('../../workspaceMembers');
  const { deleteDeveloperOfWorkspaces, forgetDeveloperOf } = await import('../../developer/privacy');
  const { ApiKey } = await import('../../../models/ApiKey');
  const { SECTIONS } = await import('../../accountExportSections');
  const ek = (await newKey(ctx.editor, ['shows:read'])).secret;
  await removeMember(String(ctx.a.ws), ctx.a.owner, ctx.editor);
  check((await call(ek, 'GET', '/shows')).body.error?.code === 'revoked_api_key', 'privacy: a removed member\'s keys stop at once');
  const section = SECTIONS.find((s) => s.name === 'apiKeys');
  const rows: unknown[] = [];
  const it = section ? await section.rows({ uid: new mongoose.Types.ObjectId(ctx.a.owner), projectIds: [], recordingIds: [], transcriptIds: [], sessionIds: [] }) : [];
  for await (const r of it as AsyncIterable<unknown>) rows.push(r);
  check(rows.length > 0 && !JSON.stringify(rows).includes('"hash"'), 'export: keys listed without the hash', rows.length);
  const bk = (await newKey(ctx.b.owner, ['shows:read'])).secret;
  await forgetDeveloperOf(ctx.b.owner);
  check((await call(bk, 'GET', '/shows')).status === 401 && (await ApiKey.countDocuments({ createdBy: new mongoose.Types.ObjectId(ctx.b.owner) })) === 0, 'privacy: account deletion removes their keys');
  const ak = (await newKey(ctx.a.owner, ['shows:read'])).secret;
  await deleteDeveloperOfWorkspaces([ctx.a.ws]);
  check((await call(ak, 'GET', '/shows')).status === 401 && (await ApiKey.countDocuments({ workspaceId: ctx.a.ws })) === 0, 'privacy: a removed workspace takes its keys');
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  process.env.MONGODB_URI = await openCheckDb('public-api');
  const express = (await import('express')).default;
  const v1 = (await import('../../../routes/v1Routes')).default;
  const social = await import('../../../queues/socialPublishQueue');
  const app = express();
  app.use(express.json());
  app.use((await import('cookie-parser')).default());
  app.use('/api/v1', v1);
  app.use('/api/developer', (await import('../../../routes/developerRoutes')).default);
  port = await freePort();
  const server: Server = await new Promise((r) => { const s = app.listen(port, '127.0.0.1', () => r(s)); });
  try {
    const ctx = await fixtures();
    await isolation(ctx);
    await meetings(ctx);
    await auth(ctx);
    await scopes(ctx);
    await limits(ctx);
    await paging(ctx);
    await posting(ctx);
    await secretReplay(ctx);
    await rollingKeys(ctx);
    await sudoMode(ctx);
    await audit(ctx);
    await privacy(ctx);
  } catch (e) {
    check(false, 'crashed', (e as Error).stack);
  } finally {
    server.close();
    await social.socialPublishQueue.obliterate({ force: true }).catch(() => undefined);
    await social.socialPublishQueue.close().catch(() => undefined);
    await closeCheckDb();
    redis.kill();
  }
  finish();
}

void main();
