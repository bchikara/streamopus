import { track } from '../analytics/track';
import mongoose from 'mongoose';
import { SocialPost, type ISocialPost, type SocialPostStatus } from '../../models/SocialPost';
import { DocVersion } from '../../models/DocVersion';
import { dropPostJob, enqueuePost } from '../../queues/socialPublishQueue';
import { currentWorkspace, loadWorkspace, workspaceRole } from '../workspaceAccess';
import { workspaceIdOfDoc } from '../activity';
import { Project } from '../../models/Project';
import { rankScoreOf } from '../momentScore/rankScore';
import { deleteMetricsOf } from './metrics/cleanup';
import { deleteAudienceOf } from './audience/audience';
import { deleteCompetitorsOf } from './competitors/competitors';
import { can } from '../../utils/workspaceRoles';
import { accountById, accountForPublish } from './accounts';
import { isSetUp, notSetUpMessage, socialConfig } from './config';
import { checkSchedule } from './postRules';
import { resolveSource, type PublishSource } from './sources';
import { isPublishPlatform, PLATFORM_NAME } from './types';
import { grants } from './oauth';
import { startDelayMs, type BuildContext, type Built } from './adapters';
import { platforms } from './platformRegistry';
import { nextQueueTime } from './postingSchedule';
import { applyDisclosure, markBuilt, type PostDisclosure } from './aiDisclosure';
import { markSponsored } from './paidPartnership';
import { applySponsor } from '../../utils/payments/sponsorRules';
import { dropPostApprovals, holdForApproval, holdNewPosts, needsApproval, postGate } from '../approvals/postGate';
import { workspaceRules } from '../approvals/target';
import { isTrashablePost } from '../../utils/trashRules';
import { trashPost } from '../trash/softMoves';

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
  platform: ISocialPost['platform'];
  accountId: string;
  accountName: string;
  source: { kind: 'export' | 'clip'; id: string; name: string };
  title: string;
  scheduledAt: string | null;
  /** The time came from the queue's posting times. */
  queued: boolean;
  status: SocialPostStatus;
  progress: number;
  error?: string;
  notes: string[];
  url?: string;
  privacy: string;
  publishedAt?: string;
  createdAt: string;
  mine: boolean;
  /** The platform's fields as the composer sends them; only while the post can still be edited. */
  fields?: Record<string, unknown>;
  /** The AI label (aiDisclosure.ts): how it was given, and whether the source required it. */
  aiDisclosure?: PostDisclosure;
  /** Held until the account is reconnected (postFailure.ts) or its recording leaves the Trash (trashHold.ts) or the owner is unsuspended; nothing is lost. */
  hold?: 'reconnect' | 'suspended' | 'trash' | 'approval';
  /** Deleted on the platform from Cue (AI activity undo). */
  removedAt?: string;
  /** Why it stopped: reconnect (lost access), policy (the platform refused it), gave-up (5 tries), other. */
  failureKind?: string;
  /** A short failure: when Cue tries again by itself. */
  nextTryAt?: string;
  /** Part of a drip (drip.ts). */
  dripId?: string;
}

const EDITABLE: SocialPostStatus[] = ['scheduled', 'waiting', 'failed'];

export function postView(p: ISocialPost, userId: string): PostView {
  const sum = platforms.get(p.platform)?.summary(p) ?? { title: p.source.name, privacy: '', fields: {} };
  return {
    id: String(p._id), platform: p.platform, accountId: String(p.accountId), accountName: p.accountName,
    source: { kind: p.source.kind, id: String(p.source.id), name: p.source.name },
    title: sum.title, scheduledAt: p.scheduledAt ? p.scheduledAt.toISOString() : null, queued: Boolean(p.queued),
    status: p.status, progress: p.progress, error: p.error, notes: p.notes ?? [],
    url: p.url, privacy: sum.privacy, publishedAt: p.publishedAt?.toISOString(), createdAt: p.createdAt.toISOString(), mine: String(p.userId) === userId,
    ...(EDITABLE.includes(p.status) ? { fields: sum.fields } : {}),
    ...(p.hold ? { hold: p.hold } : {}), ...(p.removedAt ? { removedAt: p.removedAt.toISOString() } : {}), ...(p.failure ? { failureKind: p.failure.kind } : {}), ...(p.nextTryAt && !p.hold ? { nextTryAt: p.nextTryAt.toISOString() } : {}),
    ...(p.dripId ? { dripId: String(p.dripId) } : {}),
    ...(p.aiDisclosure ? { aiDisclosure: { how: p.aiDisclosure.how, required: p.aiDisclosure.required, ...(p.aiDisclosure.field ? { field: p.aiDisclosure.field } : {}) } } : {}),
  };
}

type Target = Record<string, unknown> & { accountId?: unknown };

interface When { at: Date | null; queued: boolean }

/** Now, a chosen time, or the next free queue time ({when: 'now'|'at'|'queue', scheduledAt}). Without `when`, scheduledAt decides. */
async function resolveWhen(b: { when?: unknown; scheduledAt?: unknown }, wsId: Id): Promise<When> {
  if (b.when === 'queue') {
    const at = await nextQueueTime(wsId);
    if (!at) throw new PostError(409, 'There is no free posting time. Add posting times in Publish > Posts > Posting times, or pick a time.', 'no-slot');
    return { at, queued: true };
  }
  if (b.when === 'now') return { at: null, queued: false };
  const c = checkSchedule(b.scheduledAt);
  if (!c.ok) throw new PostError(400, c.error);
  return { at: c.at, queued: false };
}

/**
 * One target checked by its platform's adapter (fields, file limits, review
 * state), with the AI label applied first: an AI-made source is always
 * labelled, by the platform's field or the caption line, whatever the client
 * sent (aiDisclosure.ts). The composer, the Publisher and the public API all
 * come through here.
 */
function buildFields(platform: string, t: Target, src: PublishSource, at: Date | null, account?: BuildContext['account']): Built & { disclosure: PostDisclosure | null } {
  const adapter = platforms.get(platform);
  if (!adapter) throw new PostError(409, `Publishing to ${platform} is not available yet.`, 'not-available');
  const d = applyDisclosure(adapter.disclosure, applySponsor(platform, t[platform], src.sponsor), src.aiGenerated);
  const c = adapter.build(d.input, { src, at, cfg: socialConfig(), account });
  if (!c.ok) throw new PostError(400, c.errors.join(' '));
  // A sponsored source also turns on the platform's own paid-partnership switch where its API has one (paidPartnership.ts).
  const s = markSponsored(markBuilt(c.value.doc, platform, d.disclosure), platform, src.sponsor);
  return { doc: s.doc, notes: [...c.value.notes, ...d.notes, ...s.notes], disclosure: d.disclosure };
}

async function buildPost(userId: string, src: PublishSource, wsId: Id, t: Target, when: When, requestKey?: string): Promise<Record<string, unknown>> {
  const acc = await accountForPublish(userId, t.accountId);
  if (!acc) throw new PostError(404, 'That account is not connected to this workspace.');
  if (!isPublishPlatform(acc.platform)) throw new PostError(400, `Videos cannot be posted to ${PLATFORM_NAME[acc.platform]}; it is connected for going live.`);
  if (!grants(acc.platform, acc.scopes ?? [], 'publish')) throw new PostError(409, `Cue may not upload to ${acc.name} yet. Connect it again in Settings > Publishing accounts and allow uploads.`);
  if (String(acc.workspaceId) !== String(wsId)) throw new PostError(409, 'Publish to an account connected to the workspace this video is in.');
  if (!isSetUp(socialConfig(), acc.platform)) throw new PostError(503, notSetUpMessage(acc.platform), 'not-set-up');
  if (acc.status === 'reconnect') throw new PostError(409, `Reconnect ${acc.name} in Settings > Publishing accounts first.`);
  const built = buildFields(acc.platform, t, src, when.at, acc);
  return {
    workspaceId: wsId, userId: new mongoose.Types.ObjectId(userId), accountId: acc._id, platform: acc.platform, accountName: acc.name, projectId: src.projectId,
    source: { kind: src.kind, id: new mongoose.Types.ObjectId(src.id), aspect: src.aspect, name: src.name }, scheduledAt: when.at, queued: when.queued,
    // For results: the take it came from, and a clip's rank score at posting (the prediction it is judged against; the same score the Publisher uses).
    recordingId: src.recordingId, ...(src.kind === 'clip' ? { clipScore: await rankScoreOf(src.id) } : {}),
    ...(requestKey ? { requestKey } : {}), ...built.doc, notes: built.notes, ...(built.disclosure ? { aiDisclosure: built.disclosure } : {}),
  };
}

async function enqueueStart(p: ISocialPost): Promise<void> {
  await enqueuePost(String(p._id), startDelayMs(p, platforms.get(p.platform)));
}

const validKey = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v);

/** Posts already made by an earlier press of the same Publish (a resent request). */
async function earlier(userId: string, key: string | undefined): Promise<ISocialPost[]> {
  return key ? SocialPost.find({ userId: new mongoose.Types.ObjectId(userId), requestKey: key }) : [];
}

const isDuplicate = (e: unknown): boolean => (e as { code?: number }).code === 11000;

/** POST /api/social/posts {source, when?, scheduledAt?, requestKey?, targets: [{accountId, youtube|tiktok|...}]}. `extra` is set by the server only (the Publisher's draft link). */
export async function createPosts(userId: string, body: unknown, extra: Record<string, unknown> = {}): Promise<PostView[]> {
  const b = (body && typeof body === 'object' ? body : {}) as { source?: unknown; when?: unknown; scheduledAt?: unknown; targets?: unknown; requestKey?: unknown };
  const key = validKey(b.requestKey) ? b.requestKey : undefined;
  const again = await earlier(userId, key);
  if (again.length) return again.map((p) => postView(p, userId));
  const found = await resolveSource(userId, b.source);
  if (!found.ok) throw new PostError(found.status, found.message);
  const targets = Array.isArray(b.targets) ? (b.targets as Target[]).slice(0, 10) : [];
  if (!targets.length) throw new PostError(400, 'Pick at least one account to publish to.');
  const show = await Project.findById(found.src.projectId).select('userId workspaceId').lean<{ userId?: Id; workspaceId?: Id }>();
  const wsId = show ? await workspaceIdOfDoc(show) : null;
  if (!wsId) throw new PostError(404, 'That video was not found.');
  const when = await resolveWhen(b, wsId);
  const docs: Array<Record<string, unknown>> = [];
  for (const t of targets) docs.push({ ...(await buildPost(userId, found.src, wsId, t, when, key)), ...extra });
  let made: ISocialPost[];
  try {
    made = (await SocialPost.insertMany(docs)) as unknown as ISocialPost[];
  } catch (e) {
    if (isDuplicate(e)) return (await earlier(userId, key)).map((p) => postView(p, userId));
    throw e;
  }
  // "Approval required before posting": held with a request before any turn is queued.
  const held = new Set(await holdNewPosts(made, (body as { approvers?: unknown }).approvers));
  for (const p of made) if (!held.has(String(p._id))) await enqueueStart(p);
  track(userId, 'post_scheduled', { posts: made.length });
  const fresh = held.size ? await SocialPost.find({ _id: { $in: made.map((p) => p._id) } }) : made;
  return fresh.map((p) => postView(p, userId));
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
  const role = ws ? await workspaceRole(ws, userId) : null;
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
    await SocialPost.updateOne({ _id: post._id, status: 'uploading' }, { $set: { status: 'cancelled', error: 'Cancelled while uploading.', purgeAt: new Date(Date.now() + KEEP_MS) }, $unset: { hold: 1, failure: 1, nextTryAt: 1 } });
    return 'cancelled';
  }
  if (WAITING.includes(post.status)) {
    await dropPostJob(id, post.jobSeq);
    await SocialPost.updateOne({ _id: post._id }, { $set: { status: 'cancelled', purgeAt: new Date(Date.now() + KEEP_MS) }, $unset: { hold: 1, failure: 1, nextTryAt: 1 } });
    await dropPostApprovals([post._id]);
    return 'cancelled';
  }
  await SocialPost.deleteOne({ _id: post._id });
  await deleteMetricsOf({ postIds: [post._id] });
  await DocVersion.deleteMany({ kind: 'post', docId: post._id });
  await dropPostApprovals([post._id]);
  return 'removed';
}

/**
 * DELETE /api/social/posts/:id (a person's delete, agent-soft-delete): a post
 * that never went out (scheduled, waiting, failed, cancelled) goes to the
 * Trash for 30 days with its queue turn dropped, and comes back on its way on
 * restore; one uploading is cancelled and one on the platform is only removed
 * from the list, as before. Drips and the AI undo keep calling removePost.
 */
export async function deletePostToTrash(userId: string, id: string): Promise<'trashed' | 'cancelled' | 'removed'> {
  const post = await postFor(userId, id, true);
  if (isTrashablePost(post.status)) {
    if (await trashPost(post._id, userId)) return 'trashed';
    throw new PostError(409, 'It started sending meanwhile, so it was not deleted.');
  }
  return removePost(userId, id);
}

/**
 * PATCH /api/social/posts/:id {fields?, when?, scheduledAt?}: changes a post
 * that has not started (its words, its time, or both), checked again by its
 * platform. A failed post can have its words changed; it goes out on Try again.
 */
export async function editPost(userId: string, id: string, body: unknown): Promise<PostView> {
  const post = await postFor(userId, id, true);
  if (!EDITABLE.includes(post.status)) throw new PostError(409, 'Only a post that has not started can be changed.');
  const b = (body && typeof body === 'object' ? body : {}) as { fields?: unknown; when?: unknown; scheduledAt?: unknown };
  const adapter = platforms.get(post.platform);
  if (!adapter) throw new PostError(409, `Publishing to ${post.platform} is not available yet.`, 'not-available');
  const timed = b.when !== undefined || b.scheduledAt !== undefined;
  if (timed && post.status === 'failed') throw new PostError(409, 'Press Try again to send a failed post.');
  const when: When = timed ? await resolveWhen(b, post.workspaceId) : { at: post.scheduledAt ?? null, queued: Boolean(post.queued) };
  const found = await resolveSource(userId, { kind: post.source.kind, id: String(post.source.id), aspect: post.source.aspect });
  if (!found.ok) throw new PostError(found.status, found.message);
  const fields = b.fields && typeof b.fields === 'object' ? b.fields : adapter.summary(post).fields;
  const account = await accountById(post.accountId);
  const built = buildFields(post.platform, { [post.platform]: fields }, found.src, when.at, account ?? undefined);
  const waiting = post.status !== 'failed';
  if (waiting) await dropPostJob(id, post.jobSeq);
  const set: Record<string, unknown> = { ...built.doc, notes: built.notes, scheduledAt: when.at, queued: when.queued, aiDisclosure: built.disclosure, lastEditedBy: new mongoose.Types.ObjectId(userId), ...(waiting ? { status: 'scheduled' } : {}) };
  const updated = await SocialPost.findOneAndUpdate({ _id: post._id, status: post.status }, { $set: set }, { new: true });
  if (!updated) throw new PostError(409, 'It started sending meanwhile, so it was not changed.');
  // A changed post under "Approval required before posting" needs a fresh approval, a failed one too
  // (its round is open before Try again; postGate checks the content hash at send time either way).
  const ws = await workspaceRules(updated.workspaceId);
  if (needsApproval(ws, updated)) {
    await holdForApproval(updated, ws, [], true);
    return postView((await SocialPost.findById(updated._id)) as ISocialPost, userId);
  }
  if (waiting) await enqueueStart(updated);
  return postView(updated, userId);
}

/** Sends a failed post once more (a YouTube upload goes on from where it stopped when its session is still open). */
export async function retryPost(userId: string, id: string): Promise<PostView> {
  const post = await postFor(userId, id, true);
  if (post.status !== 'failed') throw new PostError(409, 'Only a failed post can be tried again.');
  // Try again is a person's decision: a Publisher post sent this way no longer counts as autopilot's.
  const byPerson = post.publisher ? { 'publisher.auto': false } : {};
  await SocialPost.updateOne({ _id: post._id }, { $set: { status: 'scheduled', attempts: 0, progress: 0, scheduledAt: null, queued: false, ...byPerson }, $unset: { error: 1, purgeAt: 1, remoteId: 1, url: 1, processingAt: 1, failure: 1, hold: 1, nextTryAt: 1 } });
  // "Approval required before posting": Try again goes through the gate with the person retrying.
  const fresh = await SocialPost.findById(post._id);
  if (fresh && (await postGate(fresh, userId)) === 'hold') return postView((await SocialPost.findById(post._id)) as ISocialPost, userId);
  await enqueuePost(id, 0);
  return postView((await SocialPost.findById(post._id)) as ISocialPost, userId);
}

/** Account deletion: their posts go with their results (the videos stay on the platforms). */
export async function deletePostsOf(userId: Id): Promise<void> {
  const ids = await SocialPost.find({ userId }).distinct('_id');
  await SocialPost.deleteMany({ userId });
  await deleteMetricsOf({ userId });
  // Audience rows of accounts they connected; competitors they added stay with the workspace without their name.
  await deleteAudienceOf({ userId });
  await deleteCompetitorsOf({ userId });
  if (ids.length) await DocVersion.deleteMany({ kind: 'post', docId: { $in: ids } });
  await dropPostApprovals(ids);
}
