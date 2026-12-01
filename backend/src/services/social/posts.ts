import mongoose from 'mongoose';
import { SocialPost, type ISocialPost, type SocialPostStatus } from '../../models/SocialPost';
import { dropPostJob, enqueuePost } from '../../queues/socialPublishQueue';
import { currentWorkspace, loadWorkspace, roleIn } from '../workspaceAccess';
import { workspaceIdOfDoc } from '../activity';
import { Project } from '../../models/Project';
import { can } from '../../utils/workspaceRoles';
import { accountForPublish } from './accounts';
import { isSetUp, notSetUpMessage, socialConfig } from './config';
import { checkSchedule, checkTiktok, checkYoutube, youtubePublishAt } from './postRules';
import { checkFacebook, checkInstagram } from './metaRules';
import { resolveSource, type PublishSource } from './sources';
import { isPublishPlatform, PLATFORM_NAME, type SocialPlatform } from './types';
import { isLx } from './oauthLx';
import { buildLxFields, lxPostTitle } from './lxPosts';
import { grants } from './oauth';

/**
 * Posts: made from the composer (one per chosen account), listed for the
 * calendar, cancelled or moved while they wait, tried again after a failure.
 */

type Id = mongoose.Types.ObjectId;
const KEEP_MS = 400 * 86_400_000;

export class PostError extends Error {
  constructor(public status: number, message: string, public code = '') { super(message); }
}

export interface PostView {
  id: string;
  platform: SocialPlatform;
  accountId: string;
  accountName: string;
  source: { kind: 'export' | 'clip'; id: string; name: string };
  title: string;
  scheduledAt: string | null;
  status: SocialPostStatus;
  progress: number;
  error?: string;
  notes: string[];
  url?: string;
  privacy: string;
  publishedAt?: string;
  createdAt: string;
  mine: boolean;
}

function privacyOf(p: ISocialPost): string {
  if (p.platform === 'youtube') return p.youtube?.privacy ?? 'private';
  if (p.platform === 'tiktok') return p.tiktok?.mode === 'inbox' ? 'draft' : p.tiktok?.privacy ?? '';
  return 'public';
}

function titleOf(p: ISocialPost): string {
  if (isLx(p.platform)) return lxPostTitle(p);
  if (p.platform === 'youtube') return p.youtube?.title ?? p.source.name;
  const text = p.platform === 'tiktok' ? p.tiktok?.caption : p.platform === 'instagram' ? p.instagram?.caption : p.facebook?.title || p.facebook?.description;
  return (text || p.source.name).slice(0, 120);
}

export function postView(p: ISocialPost, userId: string): PostView {
  const privacy = privacyOf(p);
  return {
    id: String(p._id), platform: p.platform, accountId: String(p.accountId), accountName: p.accountName,
    source: { kind: p.source.kind, id: String(p.source.id), name: p.source.name },
    title: titleOf(p),
    scheduledAt: p.scheduledAt ? p.scheduledAt.toISOString() : null, status: p.status, progress: p.progress, error: p.error, notes: p.notes ?? [],
    url: p.url, privacy, publishedAt: p.publishedAt?.toISOString(), createdAt: p.createdAt.toISOString(), mine: String(p.userId) === userId,
  };
}

interface Target { accountId?: unknown; youtube?: unknown; tiktok?: unknown; instagram?: unknown; facebook?: unknown; linkedin?: unknown; x?: unknown }

/** Instagram and Facebook fields, checked against the file (shape, length, size). */
function metaFields(platform: 'instagram' | 'facebook', t: Target, src: PublishSource): { fields: Record<string, unknown>; notes: string[] } {
  const media = { aspect: src.aspect, durationSec: src.durationSec, size: src.size };
  const c = platform === 'instagram' ? checkInstagram(t.instagram, media) : checkFacebook(t.facebook, media);
  if (!c.ok) throw new PostError(400, c.errors.join(' '));
  return { fields: { [platform]: c.value }, notes: c.notes };
}

async function buildPost(userId: string, src: PublishSource, wsId: Id, t: Target, at: Date | null): Promise<{ doc: Record<string, unknown>; notes: string[] }> {
  const acc = await accountForPublish(userId, t.accountId);
  if (!acc) throw new PostError(404, 'That account is not connected to this workspace.');
  if (!isPublishPlatform(acc.platform)) throw new PostError(400, `Videos cannot be posted to ${PLATFORM_NAME[acc.platform]}; it is connected for going live.`);
  if (!grants(acc.platform, acc.scopes ?? [], 'publish')) throw new PostError(409, `Cue may not upload to ${acc.name} yet. Connect it again in Settings > Connected accounts and allow uploads.`);
  if (String(acc.workspaceId) !== String(wsId)) throw new PostError(409, 'Publish to an account connected to the workspace this video is in.');
  const cfg = socialConfig();
  if (!isSetUp(cfg, acc.platform)) throw new PostError(503, notSetUpMessage(acc.platform), 'not-set-up');
  if (acc.status === 'reconnect') throw new PostError(409, `Reconnect ${acc.name} in Settings > Connected accounts first.`);
  const base = { workspaceId: wsId, userId: new mongoose.Types.ObjectId(userId), accountId: acc._id, platform: acc.platform, accountName: acc.name, projectId: src.projectId, source: { kind: src.kind, id: new mongoose.Types.ObjectId(src.id), aspect: src.aspect, name: src.name }, scheduledAt: at };
  if (isLx(acc.platform)) {
    const lx = buildLxFields(acc, t, src, cfg);
    if (!lx.ok) throw new PostError(400, lx.errors.join(' '));
    return { doc: { ...base, ...lx.value, notes: lx.notes }, notes: lx.notes };
  }
  if (acc.platform === 'youtube') {
    const c = checkYoutube(t.youtube, cfg.youtube.audited);
    if (!c.ok) throw new PostError(400, c.errors.join(' '));
    return { doc: { ...base, youtube: { ...c.value, publishAt: youtubePublishAt(c.value, cfg.youtube.audited, at) }, notes: c.notes }, notes: c.notes };
  }
  if (acc.platform === 'instagram' || acc.platform === 'facebook') {
    const m = metaFields(acc.platform, t, src);
    return { doc: { ...base, ...m.fields, notes: m.notes }, notes: m.notes };
  }
  const c = checkTiktok(t.tiktok, cfg.tiktok.audited);
  if (!c.ok) throw new PostError(400, c.errors.join(' '));
  const notes = c.value.mode === 'inbox' ? ['Goes to your TikTok inbox as a draft. Open TikTok to finish and post it.'] : [];
  return { doc: { ...base, tiktok: c.value, notes }, notes };
}

/** POST /api/social/posts {source, scheduledAt?, targets: [{accountId, youtube|tiktok}]}. */
export async function createPosts(userId: string, body: unknown): Promise<PostView[]> {
  const b = (body && typeof body === 'object' ? body : {}) as { source?: unknown; scheduledAt?: unknown; targets?: unknown };
  const found = await resolveSource(userId, b.source);
  if (!found.ok) throw new PostError(found.status, found.message);
  const when = checkSchedule(b.scheduledAt);
  if (!when.ok) throw new PostError(400, when.error);
  const targets = Array.isArray(b.targets) ? (b.targets as Target[]).slice(0, 10) : [];
  if (!targets.length) throw new PostError(400, 'Pick at least one account to publish to.');
  const show = await Project.findById(found.src.projectId).select('userId workspaceId').lean<{ userId?: Id; workspaceId?: Id }>();
  const wsId = show ? await workspaceIdOfDoc(show) : null;
  if (!wsId) throw new PostError(404, 'That video was not found.');
  const built: Array<{ doc: Record<string, unknown>; notes: string[] }> = [];
  for (const t of targets) built.push(await buildPost(userId, found.src, wsId, t, when.at));
  const made = (await SocialPost.insertMany(built.map((x) => x.doc))) as unknown as ISocialPost[];
  for (const p of made) {
    const delay = p.scheduledAt && !p.youtube?.publishAt ? Math.max(0, p.scheduledAt.getTime() - Date.now()) : 0;
    await enqueuePost(String(p._id), delay);
  }
  return made.map((p) => postView(p, userId));
}

/** The calendar: posts of the current workspace, newest time first (scheduled ones by their time). */
export async function listPosts(userId: string, q: { from?: unknown; to?: unknown; source?: unknown }): Promise<PostView[]> {
  const { ws } = await currentWorkspace(userId);
  const filter: Record<string, unknown> = { workspaceId: ws._id };
  if (typeof q.source === 'string' && mongoose.Types.ObjectId.isValid(q.source)) filter['source.id'] = new mongoose.Types.ObjectId(q.source);
  const from = typeof q.from === 'string' ? new Date(q.from) : null;
  const to = typeof q.to === 'string' ? new Date(q.to) : null;
  const range: Record<string, Date> = {};
  if (from && !Number.isNaN(from.getTime())) range.$gte = from;
  if (to && !Number.isNaN(to.getTime())) range.$lt = to;
  if (Object.keys(range).length) filter.$or = [{ scheduledAt: range }, { scheduledAt: null, createdAt: range }];
  const rows = await SocialPost.find(filter).sort({ createdAt: -1 }).limit(300);
  return rows.map((p) => postView(p, userId));
}

/** A post the caller may see (any member) or change (editors and up). */
export async function postFor(userId: string, id: unknown, change: boolean): Promise<ISocialPost> {
  const post = typeof id === 'string' && mongoose.Types.ObjectId.isValid(id) ? await SocialPost.findById(id) : null;
  const ws = post ? await loadWorkspace(post.workspaceId) : null;
  const role = ws ? roleIn(ws, userId) : null;
  if (!post || !role) throw new PostError(404, 'That post was not found.');
  if (change && !can(role, 'edit')) throw new PostError(403, 'Viewers cannot change posts. Ask an admin for Editor access.');
  return post;
}

const WAITING: SocialPostStatus[] = ['scheduled', 'waiting'];

/** Cancels a post still waiting; a finished one is only removed from the list (the video stays on the platform). */
export async function removePost(userId: string, id: string): Promise<'cancelled' | 'removed'> {
  const post = await postFor(userId, id, true);
  if (post.status === 'uploading' || post.status === 'processing') {
    if (post.status === 'processing') throw new PostError(409, `It is already on ${PLATFORM_NAME[post.platform]}; remove it there.`);
    await SocialPost.updateOne({ _id: post._id, status: 'uploading' }, { $set: { status: 'cancelled', error: 'Cancelled while uploading.', purgeAt: new Date(Date.now() + KEEP_MS) } });
    return 'cancelled';
  }
  if (WAITING.includes(post.status)) {
    await dropPostJob(id, post.jobSeq);
    await SocialPost.updateOne({ _id: post._id }, { $set: { status: 'cancelled', purgeAt: new Date(Date.now() + KEEP_MS) } });
    return 'cancelled';
  }
  await SocialPost.deleteOne({ _id: post._id });
  return 'removed';
}

/** Moves a waiting post to another time (or now). */
export async function reschedulePost(userId: string, id: string, raw: unknown): Promise<PostView> {
  const post = await postFor(userId, id, true);
  if (!WAITING.includes(post.status)) throw new PostError(409, 'Only a post that has not started can be moved.');
  const when = checkSchedule(raw);
  if (!when.ok) throw new PostError(400, when.error);
  const cfg = socialConfig();
  const publishAt = post.youtube ? youtubePublishAt(post.youtube, cfg.youtube.audited, when.at) : undefined;
  await dropPostJob(id, post.jobSeq);
  await SocialPost.updateOne({ _id: post._id }, { $set: { scheduledAt: when.at, status: 'scheduled', ...(post.youtube ? { 'youtube.publishAt': publishAt } : {}) } });
  const delay = when.at && !publishAt ? Math.max(0, when.at.getTime() - Date.now()) : 0;
  await enqueuePost(id, delay);
  return postView((await SocialPost.findById(post._id)) as ISocialPost, userId);
}

/** Sends a failed post once more (a YouTube upload goes on from where it stopped when its session is still open). */
export async function retryPost(userId: string, id: string): Promise<PostView> {
  const post = await postFor(userId, id, true);
  if (post.status !== 'failed') throw new PostError(409, 'Only a failed post can be tried again.');
  await SocialPost.updateOne({ _id: post._id }, { $set: { status: 'scheduled', attempts: 0, progress: 0, scheduledAt: null }, $unset: { error: 1, purgeAt: 1, remoteId: 1, url: 1, processingAt: 1 } });
  await enqueuePost(id, 0);
  return postView((await SocialPost.findById(post._id)) as ISocialPost, userId);
}

/** Account deletion: their posts go (the videos stay on the platforms). */
export async function deletePostsOf(userId: Id): Promise<void> {
  await SocialPost.deleteMany({ userId });
}
