/**
 * The platforms' paid-partnership switches end to end (mon-sponsorship;
 * services/social/paidPartnership.ts), against a real local Mongo and the
 * in-process fake platforms (stub/fakePlatforms.ts), no network:
 * - a take of a show a sponsor deal covers: the Publisher drafts its clip for
 *   YouTube, Instagram and TikTok; approving the drafts makes posts whose
 *   YouTube and Instagram fields carry the switch (the client cannot clear it)
 *   and a TikTok inbox draft that says to turn it on in TikTok;
 * - a direct public TikTok post of the same clip carries it too;
 * - each adapter's real upload sends it: YouTube paidProductPlacementDetails
 *   (named in part=), TikTok brand_content_toggle true with
 *   brand_organic_toggle false, Instagram is_paid_partnership;
 * - a clip of a take no deal covers sends every switch off.
 *
 *   run:   npx tsx src/services/social/__checks__/sponsor-flags-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server, default localhost:27017), its own
 *          database per run (dropped at the end), and its own throwaway
 *          redis-server on a free port (never a shared Redis).
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { check, finish, throwawayRedis } from '../../publicApi/__checks__/harness';

process.env.MONGODB_URI = checkDbUri('sponsor-flags');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.SOCIAL_TOKEN_SECRET = 'check-only-social-token-secret-0123456789';
for (const [k, v] of Object.entries({
  YOUTUBE_CLIENT_ID: 'y', YOUTUBE_CLIENT_SECRET: 'y', TIKTOK_CLIENT_KEY: 't', TIKTOK_CLIENT_SECRET: 't', META_APP_ID: 'm', META_APP_SECRET: 'm', TIKTOK_AUDITED: 'true',
})) process.env[k] = v;
process.env.SOCIAL_QUEUE_PREFIX = `cue-sponsor-check-${process.pid}`;
process.env.EMAIL_MODE = 'outbox';

import mongoose from 'mongoose';
import type { ISocialPost } from '../../../models/SocialPost';

type Id = mongoose.Types.ObjectId;
const PLATFORMS = ['youtube', 'tiktok', 'instagram'] as const;
type P = (typeof PLATFORMS)[number];
interface Ctx { owner: string; sponsoredClip: string; plainClip: string; sponsoredTake: Id; acc: Record<P, string> }

const signals = { paceRatio: 1.2, hookCount: 1, questionCount: 1, meanConfidence: 0.9, durationSec: 40 };
const soon = (ms: number) => new Date(Date.now() + ms).toISOString();
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

async function fixtures(): Promise<Ctx> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project, Recording } = await import('../../../models/Project');
  const { Clip } = await import('../../../models/Clip');
  const { SocialAccount } = await import('../../../models/SocialAccount');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { PublisherDraft } = await import('../../../models/PublisherDraft');
  const SponsorDeal = (await import('../../../models/SponsorDeal')).default;
  const { PURPOSE_SCOPES } = await import('../oauth');
  const { seal } = await import('../../../utils/secretBox');
  const { STUB_META, STUB_TIKTOK, STUB_YOUTUBE } = await import('../stub/fakePlatforms');
  await Promise.all([SocialPost.init(), PublisherDraft.init()]);
  const u = await User.create({ name: 'Sam Sponsor', email: `sam.sponsor.${process.pid}@example.test`, provider: 'local', emailVerified: true });
  const ws = await Workspace.create({ name: 'Sponsor team', ownerId: u._id, members: [{ userId: u._id, role: 'owner', joinedAt: new Date() }] });
  await User.updateOne({ _id: u._id }, { $set: { currentWorkspaceId: ws._id } });
  const show = await Project.create({ userId: u._id, workspaceId: ws._id, name: 'Sponsored show' });
  const sessionId = new mongoose.Types.ObjectId();
  await mongoose.connection.db?.collection('sessions').insertOne({ _id: sessionId, userId: u._id, projectId: show._id, shareToken: `sp-${sessionId}` });
  await SponsorDeal.create({ userId: u._id, brand: 'Acme', link: 'https://acme.test/cue', sessionIds: [sessionId] });
  const sponsoredTake = await Recording.create({ projectId: show._id, sessionId, name: 'Sponsored take', duration: 40, status: 'ready' });
  const plainTake = await Recording.create({ projectId: show._id, name: 'Plain take', duration: 40, status: 'ready' });
  const clip = (take: Id, n: string) => Clip.create({
    recordingId: take, projectId: show._id, userId: u._id, startSec: 0, endSec: 40, transcript: 'Consistency grows podcasts. Here is how.',
    title: `Moment ${n}`, score: 95, signals, reasons: ['a strong hook'], detectorVersion: 'sponsor-check', status: 'ready', s3Key: `clips/check/${n}.mp4`, size: 2_000_000, aspectRatio: '9:16',
  });
  const sponsoredClip = await clip(sponsoredTake._id as Id, 'sponsored');
  const plainClip = await clip(plainTake._id as Id, 'plain');
  const external: Record<P, { id: string; handle: string }> = {
    youtube: { id: STUB_YOUTUBE.id, handle: STUB_YOUTUBE.handle }, tiktok: { id: STUB_TIKTOK.openId, handle: STUB_TIKTOK.username }, instagram: { id: STUB_META.igId, handle: STUB_META.igUsername },
  };
  const acc = {} as Record<P, string>;
  for (const p of PLATFORMS) {
    const a = await SocialAccount.create({
      workspaceId: ws._id, userId: u._id, platform: p, externalId: external[p].id, name: `${p} account`, handle: external[p].handle,
      accessSealed: seal(`stub-${p}-access-1`, 'platform-tokens'), refreshSealed: seal(`stub-${p}-refresh-1`, 'platform-tokens'), expiresAt: new Date(Date.now() + 3600_000),
      scopes: PURPOSE_SCOPES[p].publish ?? [],
    });
    acc[p] = String(a._id);
  }
  return { owner: String(u._id), sponsoredClip: String(sponsoredClip._id), plainClip: String(plainClip._id), sponsoredTake: sponsoredTake._id as Id, acc };
}

/** The Publisher drafts the sponsored clip; approving each draft (asking for the switch off) makes the post. */
async function publisherDrafts(ctx: Ctx): Promise<ISocialPost[]> {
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
  await runForRecording(String(ctx.sponsoredTake), null);
  const rows = await PublisherDraft.find({ clipId: ctx.sponsoredClip }).lean<Array<{ _id: Id; platform: P; fields: Record<string, unknown> }>>();
  check(rows.length === 3, 'the Publisher drafts the sponsored clip for all three accounts', rows.map((r) => r.platform));
  check(rows.every((r) => /^#ad Paid partnership with Acme/.test(String(r.fields.description ?? r.fields.caption ?? ''))), 'every draft carries the paid partnership line', rows.map((r) => r.fields));
  const posts: ISocialPost[] = [];
  for (const r of rows) {
    await drafts.approveDraft(ctx.owner, String(r._id), { fields: { ...r.fields, paidPartnership: false } });
    const done = await PublisherDraft.findById(r._id).lean<{ postId?: Id }>();
    const post = done?.postId ? await SocialPost.findById(done.postId).lean<ISocialPost>() : null;
    if (post) posts.push(post);
  }
  const by = (p: P) => posts.find((x) => x.platform === p);
  check(rec(by('youtube')?.youtube).paidPartnership === true, 'approved YouTube draft: the switch is on though the client asked for it off', by('youtube')?.youtube);
  check(rec(by('instagram')?.instagram).paidPartnership === true, 'approved Instagram draft: the switch is on', by('instagram')?.instagram);
  const tt = by('tiktok');
  check(tt?.tiktok?.mode === 'inbox' && rec(tt.tiktok).paidPartnership === undefined && (tt.notes ?? []).some((n) => /Branded content/.test(n)), 'TikTok inbox draft: no switch, told to turn it on in TikTok', { f: tt?.tiktok, n: tt?.notes });
  return posts;
}

async function directPosts(ctx: Ctx): Promise<{ ttDirect: ISocialPost; plainYt: ISocialPost }> {
  const { createPosts } = await import('../posts');
  const { SocialPost } = await import('../../../models/SocialPost');
  const tiktok = { caption: 'Watch this', mode: 'direct', privacy: 'PUBLIC_TO_EVERYONE', disableComment: false, disableDuet: false, disableStitch: false };
  const [a] = await createPosts(ctx.owner, { source: { kind: 'clip', id: ctx.sponsoredClip }, when: 'at', scheduledAt: soon(3600_000), targets: [{ accountId: ctx.acc.tiktok, tiktok }], requestKey: `sp-tt-${process.pid}` });
  const youtube = { title: 'Plain', description: 'No sponsor here', madeForKids: false, privacy: 'private', paidPartnership: true };
  const [b] = await createPosts(ctx.owner, { source: { kind: 'clip', id: ctx.plainClip }, when: 'at', scheduledAt: soon(3600_000), targets: [{ accountId: ctx.acc.youtube, youtube }], requestKey: `sp-yt-${process.pid}` });
  const ttDirect = await SocialPost.findById(a.id).lean<ISocialPost>();
  const plainYt = await SocialPost.findById(b.id).lean<ISocialPost>();
  check(rec(ttDirect?.tiktok).paidPartnership === true, 'a direct public TikTok post of the sponsored clip: switch on', ttDirect?.tiktok);
  check(rec(plainYt?.youtube).paidPartnership === undefined && !String(plainYt?.youtube?.description).includes('#ad'), 'a clip no deal covers: no switch, no line, whatever the client sent', plainYt?.youtube);
  if (!ttDirect || !plainYt) throw new Error('posts missing');
  return { ttDirect, plainYt };
}

/** Each post's real adapter upload against the fake platforms; returns what the fake platform received. */
async function upload(ctx: Ctx, post: ISocialPost): Promise<{ platform: string; paidPartnership: boolean; brandOrganic?: boolean } | null> {
  const { platforms } = await import('../platformRegistry');
  const { resolveSource } = await import('../sources');
  const { accountById, tokenDepsFor } = await import('../accounts');
  const { SocialPost } = await import('../../../models/SocialPost');
  const { fakePlatformHttp, stubPartnerships } = await import('../stub/fakePlatforms');
  const http = fakePlatformHttp();
  const acc = await accountById(post.accountId);
  const found = await resolveSource(ctx.owner, { kind: 'clip', id: String(post.source.id) });
  if (!acc || !found.ok) { check(false, `${post.platform}: account and source`); return null; }
  await SocialPost.updateOne({ _id: post._id }, { $set: { status: 'uploading' } });
  const deps = { http, tokens: tokenDepsFor(acc, http), mediaUrl: async () => 'https://r2.test/v.mp4', read: () => async (a: number, b: number) => Buffer.alloc(b - a + 1) };
  const before = stubPartnerships().length;
  try {
    await platforms.require(post.platform).upload((await SocialPost.findById(post._id)) as ISocialPost, acc, found.src, deps);
  } catch (error) {
    check(false, `${post.platform}: the upload ran`, (error as Error).message);
    return null;
  }
  return stubPartnerships().slice(before)[0] ?? null;
}

async function uploads(ctx: Ctx, posts: ISocialPost[], direct: { ttDirect: ISocialPost; plainYt: ISocialPost }): Promise<void> {
  const yt = await upload(ctx, posts.find((p) => p.platform === 'youtube') as ISocialPost);
  check(yt?.paidPartnership === true, 'YouTube upload: paidProductPlacementDetails.hasPaidProductPlacement, named in part=', yt);
  const ig = await upload(ctx, posts.find((p) => p.platform === 'instagram') as ISocialPost);
  check(ig?.paidPartnership === true, 'Instagram upload: is_paid_partnership on the container', ig);
  const tt = await upload(ctx, direct.ttDirect);
  check(tt?.paidPartnership === true && tt.brandOrganic === false, 'TikTok direct post: brand_content_toggle true, brand_organic_toggle false', tt);
  const plain = await upload(ctx, direct.plainYt);
  check(plain?.paidPartnership === false, 'a post no deal covers: YouTube gets no paid promotion', plain);
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('sponsor-flags');
  const q = await import('../../../queues/socialPublishQueue');
  try {
    const ctx = await fixtures();
    const posts = await publisherDrafts(ctx);
    const direct = await directPosts(ctx);
    await uploads(ctx, posts, direct);
  } catch (error) {
    check(false, 'the check ran', (error as Error).stack);
  } finally {
    await q.socialPublishQueue.obliterate({ force: true }).catch(() => undefined);
    await q.socialPublishQueue.close().catch(() => undefined);
    await closeCheckDb();
    redis.kill();
  }
  finish();
}

void main();
