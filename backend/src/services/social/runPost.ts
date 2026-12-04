import { SocialPost, type ISocialPost } from '../../models/SocialPost';
import { socialConfig } from './config';
import { pacificDay } from './quota';
import { mongoQuotaStore } from './quotaStore';
import { resolveSource } from './sources';
import { accountById, fetchHttp, tokenDepsFor } from './accounts';
import { platforms } from './platformRegistry';
import { startDelayMs } from './adapters';
import type { Http } from './types';
import { planFailure } from './retryPlan';
import { logger } from '../../utils/logger';
import { track } from '../analytics/track';
import { publisherGate } from '../publisher/sendGuard';
import { emitPostEvent } from '../webhooks/emit';
import { comingSoon } from '../../utils/comingSoon';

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

async function fail(post: ISocialPost, message: string): Promise<null> {
  await SocialPost.updateOne({ _id: post._id }, { ...finished('failed', { error: message }), $unset: { sessionSealed: 1 } });
  postEvent(post, 'post.failed', { status: 'failed', error: message }, `${String(post._id)}:${post.attempts}:${message}`);
  return null;
}

/** When the upload should start: now, or the chosen time (unless the platform publishes it at that time itself). */
const waitMs = (post: ISocialPost, now: number): number => startDelayMs(post, platforms.get(post.platform), now);

/** A Publisher post re-checks Pause all and rights before it starts: held (waits for Resume) or failed with the reason. */
async function gate(post: ISocialPost): Promise<'go' | null> {
  if (!post.publisher || !['scheduled', 'waiting'].includes(post.status)) return 'go';
  const g = await publisherGate(post);
  if (g.kind === 'go') return 'go';
  if (g.kind === 'fail') return fail(post, g.message);
  await SocialPost.updateOne({ _id: post._id, status: { $in: ['scheduled', 'waiting'] } }, { $set: { status: 'waiting', error: g.message, 'publisher.held': true } });
  return null;
}

async function upload(post: ISocialPost, http: Http, userId: string): Promise<number | null> {
  if ((await gate(post)) !== 'go') return null;
  const acc = await accountById(post.accountId);
  if (!acc) return fail(post, 'The account was disconnected. Connect it again and post once more.');
  const found = await resolveSource(userId, { kind: post.source.kind, id: String(post.source.id), aspect: post.source.aspect });
  if (!found.ok) return fail(post, found.message);
  // A post made before the AI label existed (or written around posts.ts) never goes out unlabelled; saving it again adds the label.
  if (found.src.aiGenerated && !post.aiDisclosure) return fail(post, 'This video was made with an AI avatar and the post has no AI label yet. Open the post and save it to add the label, then try again.');
  const claimed = await SocialPost.findOneAndUpdate({ _id: post._id, status: { $in: ['scheduled', 'waiting', 'uploading'] } }, { $set: { status: 'uploading' }, $inc: { attempts: 1 } }, { new: true });
  if (!claimed) return null;
  await platforms.require(post.platform).upload(claimed, acc, found.src, { http, tokens: tokenDepsFor(acc, http) });
  return 15_000;
}

async function poll(post: ISocialPost, http: Http): Promise<number | null> {
  const acc = await accountById(post.accountId);
  if (!acc) return fail(post, 'The account was disconnected before the platform finished. Check the video on the platform.');
  const adapter = platforms.require(post.platform);
  const r = await adapter.poll(post, acc, { http, tokens: tokenDepsFor(acc, http) });
  if (r.state === 'published') {
    await SocialPost.updateOne({ _id: post._id }, finished('published', { publishedAt: new Date(), ...(r.url ? { url: r.url } : {}), ...(r.postId ? { platformPostId: r.postId } : {}) }));
    track(post.userId, 'post_published', { platform: post.platform, inbox: false }, { dedupeKey: String(post._id) });
    postEvent(post, 'post.published', { status: 'published', url: r.url ?? post.url ?? null, platform_post_id: r.postId ?? null }, String(post._id));
    return null;
  }
  if (r.state === 'inbox') {
    await SocialPost.updateOne({ _id: post._id }, finished('inbox', { publishedAt: new Date() }));
    track(post.userId, 'post_published', { platform: post.platform, inbox: true }, { dedupeKey: String(post._id) });
    postEvent(post, 'post.published', { status: 'inbox', url: null, platform_post_id: null }, String(post._id));
    return null;
  }
  if (r.state === 'failed') return fail(post, r.message);
  // Each platform says how long it may take (an Instagram container lasts 24 hours).
  const limit = adapter.pollForMs ?? POLL_FOR_MS;
  if (Date.now() - (post.processingAt?.getTime() ?? Date.now()) > limit) {
    return fail(post, `The platform is still working on it after ${limit / 3600_000} hours. Check the video there.`);
  }
  if (r.note !== undefined && r.note !== post.error) await SocialPost.updateOne({ _id: post._id }, { $set: { error: r.note } });
  return r.retryInMs ?? POLL_MS;
}

async function onFailure(post: ISocialPost, error: unknown): Promise<number | null> {
  const fresh = await SocialPost.findById(post._id).select('attempts status').lean<{ attempts: number; status: string }>();
  if (!fresh || fresh.status === 'cancelled') return null;
  const plan = planFailure(error, fresh.status === 'processing' ? 1 : fresh.attempts);
  logger.warn('Social post turn failed', { postId: String(post._id), platform: post.platform, plan: plan.action, error: (error as Error).message });
  if (plan.action === 'fail') return fail(post, plan.message);
  if (plan.action === 'wait') {
    if (post.platform === 'youtube') await mongoQuotaStore.exhaust(pacificDay(Date.now()), socialConfig().youtube.dailyQuota);
    await SocialPost.updateOne({ _id: post._id }, { $set: { status: 'waiting', error: plan.message }, $inc: { attempts: -1 } });
    return plan.delayMs;
  }
  // A status check that failed stays processing; an upload goes back to waiting its turn.
  const status = fresh.status === 'processing' ? 'processing' : 'uploading';
  await SocialPost.updateOne({ _id: post._id }, { $set: { status, error: plan.message }, ...(plan.clearSession ? { $unset: { sessionSealed: 1 } } : {}) });
  return plan.delayMs;
}

export async function runPost(postId: string, http: Http = fetchHttp): Promise<number | null> {
  const post = await SocialPost.findById(postId);
  if (!post || !['scheduled', 'waiting', 'uploading', 'processing'].includes(post.status)) return null;
  if (!platforms.get(post.platform)) return fail(post, comingSoon(`Publishing to ${post.platform}`));
  const now = Date.now();
  const wait = post.status === 'processing' ? 0 : waitMs(post, now);
  if (wait > 0) return wait;
  try {
    return post.status === 'processing' ? await poll(post, http) : await upload(post, http, String(post.userId));
  } catch (error) {
    return onFailure(post, error);
  }
}
