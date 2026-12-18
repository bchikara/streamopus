/**
 * The AI label end to end against a real local Mongo, with every platform's
 * HTTP faked (no network):
 * - provenance: an avatar take is AI-made, and so is a clip cut from it and
 *   an export whose edit plays it as an added source; an ordinary export is not;
 * - the composer's route (POST /api/social/posts through the controller):
 *   an AI-made export to all six platforms is labelled on each, locked on
 *   whatever the client sent, LinkedIn by the caption line; an ordinary one
 *   is unchanged; editing a post cannot take the label off;
 * - the path the public API's POST /v1/posts takes (createPosts from a clip
 *   with a request key) labels a clip of an avatar take;
 * - the Publisher: drafts of an avatar take carry the label, an edit on
 *   approval cannot remove it, and an autopilot post carries it;
 * - each registered adapter's real upload sends its platform's field
 *   (YouTube containsSyntheticMedia, TikTok is_aigc, Instagram and Facebook
 *   Reel is_ai_generated, X made_with_ai) and LinkedIn the line;
 * - a post of an AI-made video with no label (made before the label
 *   existed) is refused at send time.
 *
 *   run:   npx tsx src/services/social/__checks__/ai-disclosure-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server, default localhost:27017). Uses
 *          a database of its own per run (utils/__checks__/checkDb.ts, dropped
 *          at the end) and starts its own throwaway redis-server on a free port;
 *          it refuses to run without redis-server rather than touch a shared Redis.
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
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
  if (spawnSync('redis-server', ['--version']).status !== 0) throw new Error('redis-server is not installed; this check never uses a shared Redis.');
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  for (let i = 0; i < 50; i++) {
    const up = await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (up) break;
    await pause(100);
  }
  return child;
}

process.env.MONGODB_URI = checkDbUri('ai-disclosure');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.SOCIAL_TOKEN_SECRET = 'check-only-social-token-secret-0123456789';
for (const [k, v] of Object.entries({
  YOUTUBE_CLIENT_ID: 'y', YOUTUBE_CLIENT_SECRET: 'y', TIKTOK_CLIENT_KEY: 't', TIKTOK_CLIENT_SECRET: 't', META_APP_ID: 'm', META_APP_SECRET: 'm',
  LINKEDIN_CLIENT_ID: 'l', LINKEDIN_CLIENT_SECRET: 'l', X_CLIENT_ID: 'x', X_CLIENT_SECRET: 'x',
})) process.env[k] = v;
process.env.SOCIAL_QUEUE_PREFIX = `cue-ai-check-${process.pid}`;
process.env.EMAIL_MODE = 'outbox';

import mongoose from 'mongoose';
import type { ISocialPost } from '../../../models/SocialPost';
import type { Http } from '../types';

type Id = mongoose.Types.ObjectId;
const PLATFORMS = ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'] as const;
type P = (typeof PLATFORMS)[number];
interface Ctx {
  owner: string; wsId: Id; showId: Id; avatarTake: Id; plainTake: Id;
  aiExport: string; plainExport: string; aiClip: string; acc: Record<P, string>;
}

const signals = { paceRatio: 1.2, hookCount: 1, questionCount: 1, meanConfidence: 0.9, durationSec: 40 };
const soon = (ms: number) => new Date(Date.now() + ms).toISOString();
const LINE = 'Made with an AI avatar';

/** What the composer sends: the client says no AI label anywhere. */
const fieldsFor = (p: P, words = 'New video'): Record<string, unknown> => ({
  youtube: { title: 'Avatar video', description: words, madeForKids: false, privacy: 'private', aiGenerated: false },
  tiktok: { caption: words, mode: 'direct', privacy: 'SELF_ONLY', aiGenerated: false },
  instagram: { caption: words, aiGenerated: false },
  facebook: { format: 'reel', description: words, aiGenerated: false },
  linkedin: { commentary: words, author: 'member' },
  x: { text: words, aiGenerated: false },
})[p];

async function fixtures(): Promise<Ctx> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording, Export } = await import('../../../models/Project');
  const { Clip } = await import('../../../models/Clip');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { PublisherDraft } = await import('../../../models/PublisherDraft');
  const { PURPOSE_SCOPES } = await import('../oauth');
  const { seal } = await import('../../../utils/secretBox');
  await Promise.all([SocialPost.init(), PublisherDraft.init()]);
  const u = await User.create({ name: 'Ava Label', email: `ava.label.${process.pid}@example.test`, provider: 'local', emailVerified: true });
  const ws = await Workspace.create({ name: 'Label team', ownerId: u._id, members: [{ userId: u._id, role: 'owner', joinedAt: new Date() }] });
  await User.updateOne({ _id: u._id }, { $set: { currentWorkspaceId: ws._id } });
  const show = await Project.create({ userId: u._id, workspaceId: ws._id, name: 'Label show' });
  const avatarTake = await Recording.create({ projectId: show._id, name: 'Avatar take', duration: 40, status: 'ready', importTags: { type: 'video', duration: 40, origin: 'avatar' } });
  const plainTake = await Recording.create({ projectId: show._id, name: 'Camera take', duration: 40, status: 'ready', importTags: { type: 'video', duration: 40, origin: 'upload' } });
  const exp = (doc: unknown) => Export.create({
    projectId: show._id, recordingId: plainTake._id, editId: new mongoose.Types.ObjectId(), userId: u._id, name: 'Cut', format: 'mp4', kind: 'video', status: 'ready',
    resolution: '1080x1920', durationSec: 40, doc, files: [{ name: 'cut.mp4', key: 'exports/check/cut.mp4', sizeBytes: 2_000_000, contentType: 'video/mp4' }],
  });
  // The edit plays the avatar take as an added source: the export is AI-made through the edit sources.
  const aiExport = await exp({ format: '9:16', clips: [{ start: 0, end: 40 }], sources: [{ id: String(avatarTake._id), at: 100000, dur: 40 }] });
  const plainExport = await exp({ format: '9:16', clips: [{ start: 0, end: 40 }] });
  const aiClip = await Clip.create({
    recordingId: avatarTake._id, projectId: show._id, userId: u._id, startSec: 0, endSec: 40, transcript: 'Hello from my avatar. Consistency grows podcasts.',
    title: 'Avatar moment', score: 95, signals, reasons: ['a strong hook'], detectorVersion: 'ai-check', status: 'ready', s3Key: 'clips/check/ai.mp4', size: 2_000_000, aspectRatio: '9:16',
  });
  const acc = {} as Record<P, string>;
  for (const p of PLATFORMS) {
    const a = await SocialAccount.create({
      workspaceId: ws._id, userId: u._id, platform: p, externalId: `${p}-${process.pid}`, name: `${p} account`, handle: 'me',
      accessSealed: seal('fake-access', 'platform-tokens'), refreshSealed: seal('fake-refresh', 'platform-tokens'), expiresAt: new Date(Date.now() + 3600_000),
      scopes: PURPOSE_SCOPES[p].publish ?? [],
    });
    acc[p] = String(a._id);
  }
  return {
    owner: String(u._id), wsId: ws._id as Id, showId: show._id as Id, avatarTake: avatarTake._id as Id, plainTake: plainTake._id as Id,
    aiExport: String(aiExport._id), plainExport: String(plainExport._id), aiClip: String(aiClip._id), acc,
  };
}

async function provenance(ctx: Ctx): Promise<void> {
  const { resolveSource, draftFor } = await import('../sources');
  const ai = await resolveSource(ctx.owner, { kind: 'export', id: ctx.aiExport });
  const plain = await resolveSource(ctx.owner, { kind: 'export', id: ctx.plainExport });
  const clip = await resolveSource(ctx.owner, { kind: 'clip', id: ctx.aiClip });
  check(ai.ok && ai.src.aiGenerated, 'an export whose edit plays an avatar take is AI-made');
  check(plain.ok && !plain.src.aiGenerated, 'an ordinary export is not');
  check(clip.ok && clip.src.aiGenerated, 'a clip of an avatar take is AI-made');
  if (ai.ok) check((await draftFor(ai.src)).linkedin.commentary.endsWith(LINE), 'the composer starts LinkedIn with the line');
}

/** POST /api/social/posts through the controller, as the composer sends it. */
async function postViaRoute(owner: string, body: unknown): Promise<{ status: number; json: { posts?: Array<{ id: string }>; message?: string } }> {
  const { postPosts } = await import('../../../controllers/socialController');
  let status = 200;
  let json: unknown = null;
  const res = { status(s: number) { status = s; return this; }, json(j: unknown) { json = j; return this; } };
  await postPosts({ user: { userId: owner }, body } as never, res as never);
  return { status, json: json as { posts?: Array<{ id: string }>; message?: string } };
}

async function composerRoute(ctx: Ctx): Promise<ISocialPost[]> {
  const { SocialPost } = await import('../../../models/SocialPost');
  const targets = PLATFORMS.map((p) => ({ accountId: ctx.acc[p], [p]: fieldsFor(p) }));
  const r = await postViaRoute(ctx.owner, { source: { kind: 'export', id: ctx.aiExport }, when: 'at', scheduledAt: soon(3600_000), requestKey: `ai-route-${process.pid}`, targets });
  check(r.status === 201 && r.json.posts?.length === 6, 'the composer route makes six posts', r);
  const posts = await SocialPost.find({ _id: { $in: (r.json.posts ?? []).map((p) => p.id) } });
  const by = (p: P) => posts.find((x) => x.platform === p) as ISocialPost;
  for (const p of ['youtube', 'tiktok', 'instagram', 'facebook', 'x'] as const) {
    const f = by(p)?.[p] as { aiGenerated?: boolean } | undefined;
    check(f?.aiGenerated === true && by(p).aiDisclosure?.how === 'field' && by(p).aiDisclosure?.required === true, `${p}: the label field is locked on though the client said no`, { f, d: by(p)?.aiDisclosure });
  }
  check(by('linkedin')?.linkedin?.commentary === `New video\n\n${LINE}` && by('linkedin').aiDisclosure?.how === 'caption', 'linkedin: the line is in the words', by('linkedin')?.linkedin);
  const plain = await postViaRoute(ctx.owner, { source: { kind: 'export', id: ctx.plainExport }, when: 'at', scheduledAt: soon(3600_000), targets: [{ accountId: ctx.acc.youtube, youtube: fieldsFor('youtube') }, { accountId: ctx.acc.linkedin, linkedin: fieldsFor('linkedin') }] });
  const plainPosts = await SocialPost.find({ _id: { $in: (plain.json.posts ?? []).map((p) => p.id) } }).lean<ISocialPost[]>();
  check(plainPosts.length === 2 && plainPosts.every((p) => !p.aiDisclosure) && plainPosts.find((p) => p.platform === 'youtube')?.youtube?.aiGenerated === undefined, 'an ordinary video: no label', plainPosts.map((p) => p.aiDisclosure));
  check(plainPosts.find((p) => p.platform === 'linkedin')?.linkedin?.commentary === 'New video', 'an ordinary video: the words are untouched');
  return posts;
}

async function editKeepsLabel(ctx: Ctx, posts: ISocialPost[]): Promise<void> {
  const { editPost } = await import('../posts');
  const yt = posts.find((p) => p.platform === 'youtube') as ISocialPost;
  const li = posts.find((p) => p.platform === 'linkedin') as ISocialPost;
  const a = await editPost(ctx.owner, String(yt._id), { fields: { ...fieldsFor('youtube'), aiGenerated: false } });
  const b = await editPost(ctx.owner, String(li._id), { fields: { ...fieldsFor('linkedin', 'Words without it') } });
  check(a.fields?.aiGenerated === true && a.aiDisclosure?.required === true, 'editing a post cannot turn the field off', a.fields);
  check(b.fields?.commentary === `Words without it\n\n${LINE}`, 'removing the line in an edit puts it back', b.fields);
  const c = await editPost(ctx.owner, String(li._id), { fields: { ...fieldsFor('linkedin', 'An AI-generated look at my week') } });
  check(c.fields?.commentary === 'An AI-generated look at my week', 'rewording the line is kept as written', c.fields);
}

async function apiPath(ctx: Ctx): Promise<void> {
  const { createPosts } = await import('../posts');
  // Exactly the call services/publicApi/createPost.ts makes for POST /api/v1/posts.
  const [v] = await createPosts(ctx.owner, {
    source: { kind: 'clip', id: ctx.aiClip }, when: 'at', scheduledAt: soon(7200_000),
    targets: [{ accountId: ctx.acc.x, x: { text: 'From the API', aiGenerated: false } }], requestKey: `apiAiCheck${process.pid}`,
  });
  check(v.aiDisclosure?.how === 'field' && v.aiDisclosure.required && v.fields?.aiGenerated === true, 'the API path labels a clip of an avatar take', v);
}

async function publisher(ctx: Ctx): Promise<void> {
  const settings = await import('../../publisher/settings');
  const sched = await import('../postingSchedule');
  const { runForRecording } = await import('../../publisher/run');
  const drafts = await import('../../publisher/drafts');
  const { PublisherDraft } = await import('../../../models/PublisherDraft');
  const { SocialPost } = await import('../../../models/SocialPost');
  const slots = [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [{ day, minute: 9 * 60 }, { day, minute: 12 * 60 }, { day, minute: 15 * 60 }]);
  await sched.saveSchedule(ctx.owner, { timeZone: 'UTC', slots });
  await settings.saveSettings(ctx.owner, { enabled: true });
  for (const p of PLATFORMS) await settings.saveAccount(ctx.owner, ctx.acc[p], { mode: 'drafts', dailyCap: 5, weeklyCap: 20 });
  await settings.saveAccount(ctx.owner, ctx.acc.instagram, { mode: 'auto', autoThreshold: 80, dailyCap: 5, weeklyCap: 20, acknowledge: true });
  // Posts made above already hold the clip for X; the Publisher skips it there.
  await runForRecording(String(ctx.avatarTake), null);
  const rows = await PublisherDraft.find({ clipId: ctx.aiClip }).lean<Array<{ _id: Id; platform: string; status: string; fields: Record<string, unknown>; postId?: Id }>>();
  const of = (p: string) => rows.find((r) => r.platform === p);
  check(of('youtube')?.fields.aiGenerated === true, 'Publisher: the YouTube draft carries the label', of('youtube')?.fields);
  check(String(of('linkedin')?.fields.commentary ?? '').endsWith(LINE), 'Publisher: the LinkedIn draft ends with the line', of('linkedin')?.fields);
  const ig = of('instagram');
  const igPost = ig?.postId ? await SocialPost.findById(ig.postId).lean<ISocialPost>() : null;
  check(ig?.status === 'queued' && igPost?.publisher?.auto === true && igPost.instagram?.aiGenerated === true && igPost.aiDisclosure?.required === true, 'Publisher autopilot: the post carries the label', { s: ig?.status, d: igPost?.aiDisclosure });
  const yt = of('youtube');
  if (yt) {
    await drafts.approveDraft(ctx.owner, String(yt._id), { fields: { ...yt.fields, aiGenerated: false } });
    const done = await PublisherDraft.findById(yt._id).lean<{ status: string; postId?: Id }>();
    const post = done?.postId ? await SocialPost.findById(done.postId).lean<ISocialPost>() : null;
    check(post?.youtube?.aiGenerated === true && post.aiDisclosure?.required === true, 'Publisher: approving with the label turned off still labels the post', { s: done?.status, d: post?.aiDisclosure });
  }
  const li = of('linkedin');
  if (li) {
    const edited = await drafts.editDraft(ctx.owner, String(li._id), { fields: { ...li.fields, commentary: 'Edited words' } });
    check(String((edited as { fields?: Record<string, unknown> }).fields?.commentary) === `Edited words\n\n${LINE}`, 'Publisher: editing a draft cannot remove the line', edited);
  }
}

interface Seen { method: string; url: string; body: string }

/** Every platform's API as far as the upload and the post need it. */
function fakePlatforms(seen: Seen[]): Http {
  const r = (status: number, json?: unknown, headers?: Record<string, string>) => new Response(json === undefined || status === 204 ? null : JSON.stringify(json), { status, headers });
  return async (url, init) => {
    const u = String(url);
    const body = typeof init?.body === 'string' ? init.body : '';
    seen.push({ method: init?.method ?? 'GET', url: u, body });
    const ok = (data: unknown) => r(200, { data, error: { code: 'ok' } });
    if (u.startsWith('https://www.googleapis.com/upload/youtube/v3/videos')) return r(200, {}, { location: 'https://upload.test/yt' });
    if (u === 'https://upload.test/yt') return r(200, { id: 'yt1' });
    if (u.endsWith('/post/publish/creator_info/query/')) return ok({ creator_username: 'me', privacy_level_options: ['SELF_ONLY'], max_video_post_duration_sec: 600 });
    if (u.endsWith('/video/init/')) return ok({ publish_id: 'tt1', upload_url: 'https://upload.test/tt' });
    if (u === 'https://upload.test/tt') return r(201);
    if (u.includes('/content_publishing_limit')) return r(200, { data: [{ quota_usage: 0, config: { quota_total: 50 } }] });
    if (/graph\.facebook\.com\/[^/]+\/[^/]+\/media$/.test(u)) return r(200, { id: 'igc1' });
    if (u.includes('/video_reels?')) return r(200, { success: true });
    if (u.endsWith('/video_reels')) return r(200, { video_id: 'fbr1', upload_url: 'https://upload.test/fbr' });
    if (u === 'https://upload.test/fbr') return r(200, { success: true });
    if (u.endsWith('/videos')) return r(200, { id: 'fbv1' });
    if (u.endsWith('/rest/videos?action=initializeUpload')) return r(200, { value: { video: 'urn:li:video:V1', uploadToken: '', uploadInstructions: [{ uploadUrl: 'https://upload.test/li', firstByte: 0, lastByte: 1_999_999 }] } });
    if (u === 'https://upload.test/li') return r(200, undefined, { etag: 'e1' });
    if (u.endsWith('/rest/videos?action=finalizeUpload')) return r(200);
    if (u.includes('/rest/videos/')) return r(200, { status: 'AVAILABLE' });
    if (u.endsWith('/rest/posts')) return r(201, undefined, { 'x-restli-id': 'urn:li:share:1' });
    if (u.endsWith('/media/upload/initialize')) return r(200, { data: { id: 'm1' } });
    if (u.includes('/append')) return r(204);
    if (u.includes('/finalize')) return r(200, { data: { id: 'm1' } });
    if (u.includes('/media/upload?')) return r(200, { data: { processing_info: { state: 'succeeded' } } });
    if (u.endsWith('/tweets')) return r(201, { data: { id: 't1' } });
    throw new Error(`unexpected request ${init?.method ?? 'GET'} ${u}`);
  };
}

/** Runs each post's real adapter upload (and the post step for LinkedIn and X) against the fake platforms. */
async function adapterUploads(ctx: Ctx, posts: ISocialPost[]): Promise<void> {
  const { platforms } = await import('../platformRegistry');
  const { resolveSource } = await import('../sources');
  const { accountById, tokenDepsFor } = await import('../accounts');
  const { SocialPost } = await import('../../../models/SocialPost');
  for (const p of PLATFORMS) {
    const seen: Seen[] = [];
    const http = fakePlatforms(seen);
    const post = await SocialPost.findById(posts.find((x) => x.platform === p)?._id);
    const acc = post ? await accountById(post.accountId) : null;
    const found = await resolveSource(ctx.owner, { kind: 'export', id: ctx.aiExport });
    if (!post || !acc || !found.ok) { check(false, `${p}: post, account and source`); continue; }
    await SocialPost.updateOne({ _id: post._id }, { $set: { status: 'uploading' } });
    const deps = { http, tokens: tokenDepsFor(acc, http), mediaUrl: async () => 'https://r2.test/v.mp4', read: () => async (a: number, b: number) => Buffer.alloc(b - a + 1) };
    const adapter = platforms.require(p);
    try {
      await adapter.upload((await SocialPost.findById(post._id)) as ISocialPost, acc, found.src, deps);
      if (p === 'linkedin' || p === 'x') await adapter.poll((await SocialPost.findById(post._id)) as ISocialPost, acc, deps);
    } catch (error) {
      check(false, `${p}: the upload ran`, (error as Error).message);
      continue;
    }
    const json = (s: Seen | undefined) => (s?.body.startsWith('{') ? (JSON.parse(s.body) as Record<string, unknown>) : {});
    const form = (s: Seen | undefined) => new URLSearchParams(s?.body ?? '');
    if (p === 'youtube') check((json(seen.find((s) => s.url.includes('/upload/youtube/v3/videos'))).status as Record<string, unknown>)?.containsSyntheticMedia === true, 'YouTube upload: status.containsSyntheticMedia', seen.map((s) => s.url));
    if (p === 'tiktok') check((json(seen.find((s) => s.url.endsWith('/post/publish/video/init/'))).post_info as Record<string, unknown>)?.is_aigc === true, 'TikTok upload: post_info.is_aigc');
    if (p === 'instagram') check(form(seen.find((s) => /\/media$/.test(s.url))).get('is_ai_generated') === 'true', 'Instagram upload: is_ai_generated on the container');
    if (p === 'facebook') check(new URL(seen.find((s) => s.url.includes('upload_phase=finish'))?.url ?? 'https://x.test').searchParams.get('is_ai_generated') === 'true', 'Facebook upload: is_ai_generated on the Reel finish call');
    if (p === 'x') check(json(seen.find((s) => s.url.endsWith('/tweets'))).made_with_ai === true, 'X post: made_with_ai');
    // This post's words were reworded to "An AI-generated look at my week" above: the reworded disclosure is what goes out.
    if (p === 'linkedin') check(String(json(seen.find((s) => s.url.endsWith('/rest/posts'))).commentary) === 'An AI-generated look at my week', 'LinkedIn post: the commentary carries the (reworded) disclosure');
  }
}

async function sendTimeGuard(ctx: Ctx): Promise<void> {
  const { SocialPost } = await import('../../../models/SocialPost');
  const { runPost } = await import('../runPost');
  const [p] = await SocialPost.insertMany([{
    workspaceId: ctx.wsId, userId: new mongoose.Types.ObjectId(ctx.owner), accountId: new mongoose.Types.ObjectId(ctx.acc.youtube), platform: 'youtube', accountName: 'old',
    projectId: ctx.showId, source: { kind: 'clip', id: new mongoose.Types.ObjectId(ctx.aiClip), name: 'Old post' }, status: 'scheduled', scheduledAt: null,
    youtube: { title: 'Made before the label', description: '', tags: [], categoryId: '22', privacy: 'private', madeForKids: false, thumbnail: false, chapters: false },
  }]);
  await runPost(String(p._id), fakePlatforms([]));
  const after = await SocialPost.findById(p._id).lean<ISocialPost>();
  check(after?.status === 'failed' && /AI avatar/.test(after.error ?? ''), 'a post of an AI-made video without a label is refused at send time', { s: after?.status, e: after?.error });
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('ai-disclosure');
  const q = await import('../../../queues/socialPublishQueue');
  try {
    const ctx = await fixtures();
    await provenance(ctx);
    const posts = await composerRoute(ctx);
    await editKeepsLabel(ctx, posts);
    await apiPath(ctx);
    await publisher(ctx);
    await adapterUploads(ctx, posts);
    await sendTimeGuard(ctx);
  } finally {
    await q.socialPublishQueue.obliterate({ force: true }).catch(() => undefined);
    await q.socialPublishQueue.close().catch(() => undefined);
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((error: unknown) => { process.stderr.write(`${(error as Error).stack ?? String(error)}\n`); process.exit(1); });
