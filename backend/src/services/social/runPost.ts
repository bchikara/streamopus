import { SocialPost, type ISocialPost } from '../../models/SocialPost';
import { socialConfig } from './config';
import { pacificDay } from './quota';
import { mongoQuotaStore } from './quotaStore';
import { resolveSource } from './sources';
import { accountById, fetchHttp, tokenDepsFor } from './accounts';
import { platforms } from './platformRegistry';
import { startDelayMs } from './adapters';
import { isSocialError, PLATFORM_NAME, SocialError, type Http } from './types';
import { accessToken } from './tokens';
import { planFailure } from './retryPlan';
import { logger } from '../../utils/logger';
import { track } from '../analytics/track';
import { publisherGate } from '../publisher/sendGuard';
import { claimStillApproved, postGate } from '../approvals/postGate';
import { emitPostEvent } from '../webhooks/emit';
import { comingSoon } from '../../utils/comingSoon';
import { env } from '../../config/env';
import { failPost, holdForReconnect } from './postFailure';
import { ownerSuspended } from '../trust/holds';
import { holdForTrash, sourceInTrash } from './trashHold';
import type { FailureKind } from './retryPlan';
import { DEFAULT_PLATFORM_UPLOADS, slotRetryMs, takeUploadSlot } from './publishSlots';

/**
 * One turn of a post in the publish queue: wait for its time, upload, then
 * check the platform until it is published, in the TikTok inbox, or failed.
 * Returns how long until the next turn (null: done). Failures are sorted by
 * what they mean (planFailure): a dropped connection or a 5xx tries again
 * with growing waits, an upload session that ended starts over, YouTube's
 * quota holds the post until the Pacific-time reset (Meta's rate and
 * posting limits until the time Meta gives), anything else stops
 * with the reason in plain words.
 */

const POLL_MS = 30_000;
const POLL_FOR_MS = 6 * 3600_000;
const KEEP_MS = 400 * 86_400_000;

const finished = (status: string, extra: Record<string, unknown> = {}) => ({ $set: { status, purgeAt: new Date(Date.now() + KEEP_MS), ...extra } });

/** The public API's post events (services/webhooks/emit.ts): ids and plain fields only. */
function postEvent(post: ISocialPost, type: 'post.published' | 'post.failed', extra: Record<string, unknown>, dedupe: string): void {
  const data = { post: { id: String(post._id), platform: post.platform, source: { kind: post.source.kind, id: String(post.source.id) }, ...extra } };
  void emitPostEvent(post, type, dedupe, data);
}

async function fail(post: ISocialPost, message: string, kind: FailureKind | 'other' = 'other', code = ''): Promise<null> {
  await failPost(post, message, kind, code);
  postEvent(post, 'post.failed', { status: 'failed', error: message }, `${String(post._id)}:${post.attempts}:${message}`);
  return null;
}

/** The account already needs reconnecting: hold the post without calling the platform. */
const heldAlready = (acc: { status?: string }): boolean => acc.status === 'reconnect';

/** The owner was suspended after the post was queued: hold it until staff unsuspend (services/trust/suspension.ts). */
async function holdSuspended(post: ISocialPost): Promise<null> {
  await SocialPost.updateOne({ _id: post._id, status: { $in: ['scheduled', 'waiting', 'uploading'] } }, { $set: { hold: 'suspended', error: 'Paused while the account is suspended.' } });
  return null;
}

/** When the upload should start: now, or the chosen time (unless the platform publishes it at that time itself). */
const waitMs = (post: ISocialPost, now: number): number => startDelayMs(post, platforms.get(post.platform), now);

/** A Publisher post re-checks Pause all and rights before it starts: held (waits for Resume) or failed with the reason. */
async function gate(post: ISocialPost): Promise<'go' | null> {
  if (!['scheduled', 'waiting'].includes(post.status)) return 'go';
  // "Approval required before posting": held until approved (approvals/postGate.ts).
  if ((await postGate(post)) === 'hold') return null;
  if (!post.publisher) return 'go';
  const g = await publisherGate(post);
  if (g.kind === 'go') return 'go';
  if (g.kind === 'fail') return fail(post, g.message);
  await SocialPost.updateOne({ _id: post._id, status: { $in: ['scheduled', 'waiting'] } }, { $set: { status: 'waiting', error: g.message, 'publisher.held': true } });
  return null;
}

async function upload(post: ISocialPost, http: Http, userId: string): Promise<number | null> {
  if ((await gate(post)) !== 'go') return null;
  // Its recording is in the Trash: held until a restore (trashHold.ts).
  if (post.status !== 'uploading' && await sourceInTrash(post)) return holdForTrash(post);
  const acc = await accountById(post.accountId);
  if (!acc) return fail(post, 'The account was disconnected. Connect it again and post once more.');
  if (heldAlready(acc)) return holdForReconnect(post, acc.lastError ?? `Cue can no longer post to ${acc.name}.`);
  const found = await resolveSource(userId, { kind: post.source.kind, id: String(post.source.id), aspect: post.source.aspect });
  if (!found.ok) return fail(post, found.message);
  // A post made before the AI label existed (or written around posts.ts) never goes out unlabelled; saving it again adds the label.
  if (found.src.aiGenerated && !post.aiDisclosure) return fail(post, 'This video was made with an AI avatar and the post has no AI label yet. Open the post and save it to add the label, then try again.');
  // One upload per account and a ceiling per platform across every worker (publishSlots.ts); no slot = ask again in a few seconds.
  const adapter = platforms.require(post.platform);
  const slot = await takeUploadSlot(post.platform, String(post.accountId), adapter.maxParallelUploads ?? DEFAULT_PLATFORM_UPLOADS);
  if (!slot) return slotRetryMs();
  try {
    // Never claim a held post; and what is claimed must still be what was approved (approvals/postGate.ts).
    const claimed = await SocialPost.findOneAndUpdate({ _id: post._id, status: { $in: ['scheduled', 'waiting', 'uploading'] }, hold: { $exists: false } }, { $set: { status: 'uploading' }, $inc: { attempts: 1 }, $unset: { nextTryAt: 1 } }, { new: true });
    if (!claimed) return null;
    if (!(await claimStillApproved(claimed))) return null;
    await adapter.upload(claimed, acc, found.src, { http, tokens: tokenDepsFor(acc, http) });
    return 15_000;
  } finally {
    await slot.release();
  }
}

async function poll(post: ISocialPost, http: Http): Promise<number | null> {
  const acc = await accountById(post.accountId);
  if (!acc) return fail(post, 'The account was disconnected before the platform finished. Check the video on the platform.');
  if (heldAlready(acc)) return holdForReconnect(post, acc.lastError ?? `Cue can no longer post to ${acc.name}.`);
  const adapter = platforms.require(post.platform);
  const r = await adapter.poll(post, acc, { http, tokens: tokenDepsFor(acc, http) });
  if (r.state === 'published') {
    await SocialPost.updateOne({ _id: post._id }, { ...finished('published', { publishedAt: new Date(), ...(r.url ? { url: r.url } : {}), ...(r.postId ? { platformPostId: r.postId } : {}) }), $unset: { error: 1, failure: 1, nextTryAt: 1 } });
    track(post.userId, 'post_published', { platform: post.platform, inbox: false }, { dedupeKey: String(post._id) });
    postEvent(post, 'post.published', { status: 'published', url: r.url ?? post.url ?? null, platform_post_id: r.postId ?? null }, String(post._id));
    return null;
  }
  if (r.state === 'inbox') {
    await SocialPost.updateOne({ _id: post._id }, { ...finished('inbox', { publishedAt: new Date() }), $unset: { error: 1, failure: 1, nextTryAt: 1 } });
    track(post.userId, 'post_published', { platform: post.platform, inbox: true }, { dedupeKey: String(post._id) });
    postEvent(post, 'post.published', { status: 'inbox', url: null, platform_post_id: null }, String(post._id));
    return null;
  }
  if (r.state === 'failed') return fail(post, r.message, 'policy');
  // Each platform says how long it may take (an Instagram container lasts 24 hours).
  const limit = adapter.pollForMs ?? POLL_FOR_MS;
  if (Date.now() - (post.processingAt?.getTime() ?? Date.now()) > limit) {
    return fail(post, `The platform is still working on it after ${limit / 3600_000} hours. Check the video there.`);
  }
  if (r.note !== undefined && r.note !== post.error) await SocialPost.updateOne({ _id: post._id }, { $set: { error: r.note } });
  return r.retryInMs ?? POLL_MS;
}

/**
 * The platform refused the token on a call made without a refresh in
 * between (YouTube's upload reads the token directly): refresh once now. A
 * refresh that works is a quick retry; a refused one has marked the account
 * (tokens.ts lost) and is a reconnect.
 */
async function afterAuthRefusal(post: ISocialPost, error: unknown, http: Http): Promise<unknown> {
  if (!isSocialError(error) || error.kind !== 'auth') return error;
  const acc = await accountById(post.accountId);
  if (!acc) return error;
  try {
    await accessToken(acc, tokenDepsFor(acc, http), true);
    return new SocialError('transient', `${PLATFORM_NAME[post.platform]} asked Cue to sign in again; it did. Cue will try again.`, 401, 'refreshed');
  } catch (refused) {
    return refused;
  }
}

async function onFailure(post: ISocialPost, raw: unknown, http: Http): Promise<number | null> {
  const fresh = await SocialPost.findById(post._id).select('attempts status').lean<{ attempts: number; status: string }>();
  if (!fresh || fresh.status === 'cancelled') return null;
  const error = await afterAuthRefusal(post, raw, http);
  const plan = planFailure(error, fresh.status === 'processing' ? 1 : fresh.attempts, Date.now(), env.SOCIAL_RETRY_SCALE);
  logger.warn('Social post turn failed', { postId: String(post._id), platform: post.platform, plan: plan.action, error: (error as Error).message });
  if (plan.action === 'fail') return fail(post, plan.message, plan.kind, plan.code);
  if (plan.action === 'hold') return holdForReconnect(post, plan.message, plan.code);
  if (plan.action === 'wait') {
    if (post.platform === 'youtube') await mongoQuotaStore.exhaust(pacificDay(Date.now()), socialConfig().youtube.dailyQuota);
    await SocialPost.updateOne({ _id: post._id }, { $set: { status: 'waiting', error: plan.message }, $inc: { attempts: -1 } });
    return plan.delayMs;
  }
  // A status check that failed stays processing; an upload goes back to waiting its turn.
  const status = fresh.status === 'processing' ? 'processing' : 'uploading';
  await SocialPost.updateOne({ _id: post._id }, { $set: { status, error: plan.message, nextTryAt: new Date(Date.now() + plan.delayMs) }, ...(plan.clearSession ? { $unset: { sessionSealed: 1 } } : {}) });
  return plan.delayMs;
}

export async function runPost(postId: string, http: Http = fetchHttp): Promise<number | null> {
  const post = await SocialPost.findById(postId);
  if (!post || !['scheduled', 'waiting', 'uploading', 'processing'].includes(post.status)) return null;
  // Held until the account is reconnected (reconnectRelease.ts), its recording is restored (trashHold.ts), or the owner is unsuspended (trust/suspension.ts).
  if (post.hold) return null;
  if (post.status !== 'processing' && await ownerSuspended(post.userId)) return holdSuspended(post);
  if (!platforms.get(post.platform)) return fail(post, comingSoon(`Publishing to ${post.platform}`));
  const now = Date.now();
  const wait = post.status === 'processing' ? 0 : waitMs(post, now);
  if (wait > 0) return wait;
  try {
    return post.status === 'processing' ? await poll(post, http) : await upload(post, http, String(post.userId));
  } catch (error) {
    return onFailure(post, error, http);
  }
}
