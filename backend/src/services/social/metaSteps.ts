import { SocialPost, type ISocialPost } from '../../models/SocialPost';
import type { ISocialAccount } from '../../models/SocialAccount';
import { signedMediaUrl, type MediaUrlFor } from './mediaUrl';
import { checkFacebook, checkInstagram, type FacebookFields, type InstagramFields } from './metaRules';
import { fbReel, fbVideoFromUrl, fbVideoStatus, igContainerStatus, igCreateContainer, igPermalink, igPublish, igPublishingLimit } from './metaPublish';
import { fbReelPlan, igLimitPlan } from './metaQuota';
import type { PublishSource } from './sources';
import { withToken, type TokenDeps } from './tokens';
import { SocialError, type Http } from './types';

/**
 * The Instagram and Facebook half of one post (runPost.ts decides when each
 * runs). Upload = hand Meta a signed link to the file (Instagram: create the
 * container; Facebook: the video, or the three reel calls). Poll = ask how
 * far Meta got; for Instagram, publish the container once it is FINISHED.
 * Rules are checked again here with the file as it is now.
 */

type Post = ISocialPost;
type Account = ISocialAccount;

export interface MetaStepDeps { http: Http; tokens: TokenDeps; mediaUrl?: MediaUrlFor }

/** What a poll found; `retryInMs` asks for the next look later than usual (a full posting limit). */
export type MetaPoll =
  | { state: 'processing'; retryInMs?: number; note?: string }
  | { state: 'published'; url?: string; postId?: string }
  | { state: 'failed'; message: string };

const facts = (src: PublishSource) => ({ aspect: src.aspect, durationSec: src.durationSec, size: src.size });

async function handedOver(post: Post, remoteId: string): Promise<void> {
  await SocialPost.updateOne({ _id: post._id }, { $set: { status: 'processing', remoteId, progress: 1, processingAt: new Date() }, $unset: { error: 1 } });
}

export async function uploadInstagram(post: Post, acc: Account, src: PublishSource, deps: MetaStepDeps): Promise<void> {
  const checked = checkInstagram(post.instagram as InstagramFields, facts(src));
  if (!checked.ok) throw new SocialError('fatal', checked.errors[0]);
  const f = checked.value;
  const room = igLimitPlan(await withToken(acc, deps.tokens, (t) => igPublishingLimit(deps.http, t, acc.externalId)));
  if (!room.ok) throw room.error;
  const videoUrl = await (deps.mediaUrl ?? signedMediaUrl)(src.key);
  const containerId = await withToken(acc, deps.tokens, (t) => igCreateContainer(deps.http, t, acc.externalId, {
    videoUrl, caption: f.caption, shareToFeed: f.placement === 'reels_and_feed', thumbOffsetMs: f.coverAtSec === null ? undefined : f.coverAtSec * 1000, aiGenerated: post.instagram?.aiGenerated === true,
    paidPartnership: post.instagram?.paidPartnership === true,
  }));
  await handedOver(post, containerId);
}

/** Publish times of this Page's reels in the last day, from Cue's own posts. */
async function recentReels(acc: Account, now: number): Promise<Date[]> {
  const rows = await SocialPost.find({ accountId: acc._id, platform: 'facebook', 'facebook.format': 'reel', status: { $in: ['published', 'processing'] }, updatedAt: { $gte: new Date(now - 86_400_000) } })
    .select('publishedAt processingAt').lean<Array<{ publishedAt?: Date; processingAt?: Date }>>();
  return rows.map((r) => r.publishedAt ?? r.processingAt).filter((d): d is Date => d instanceof Date);
}

export async function uploadFacebook(post: Post, acc: Account, src: PublishSource, deps: MetaStepDeps): Promise<void> {
  const checked = checkFacebook(post.facebook as FacebookFields, facts(src));
  if (!checked.ok) throw new SocialError('fatal', checked.errors[0]);
  const f = checked.value;
  const pageId = acc.metaPageId || acc.externalId;
  if (f.format === 'reel') {
    const room = fbReelPlan(await recentReels(acc, Date.now()));
    if (!room.ok) throw room.error;
  }
  const fileUrl = await (deps.mediaUrl ?? signedMediaUrl)(src.key);
  const videoId = await withToken(acc, deps.tokens, (t) => (f.format === 'reel'
    ? fbReel(deps.http, t, pageId, { fileUrl, description: f.description, aiGenerated: post.facebook?.aiGenerated === true })
    : fbVideoFromUrl(deps.http, t, pageId, { fileUrl, title: f.title, description: f.description })));
  await handedOver(post, videoId);
}

const LIMIT_WAIT_MS = 3600_000;

export async function pollInstagram(post: Post, acc: Account, deps: MetaStepDeps): Promise<MetaPoll> {
  // Published in an earlier turn that failed before the link was read: only the permalink is left.
  if (post.platformPostId) {
    const mediaId = post.platformPostId;
    return { state: 'published', url: await withToken(acc, deps.tokens, (t) => igPermalink(deps.http, t, mediaId)), postId: mediaId };
  }
  const containerId = post.remoteId ?? '';
  const c = await withToken(acc, deps.tokens, (t) => igContainerStatus(deps.http, t, containerId));
  if (c.state === 'processing') return { state: 'processing' };
  if (c.state === 'failed') return c;
  if (c.state === 'published') return { state: 'published' };
  const room = igLimitPlan(await withToken(acc, deps.tokens, (t) => igPublishingLimit(deps.http, t, acc.externalId)));
  if (!room.ok) return { state: 'processing', retryInMs: LIMIT_WAIT_MS, note: room.error.message };
  const mediaId = await withToken(acc, deps.tokens, (t) => igPublish(deps.http, t, acc.externalId, containerId));
  // The media id is kept the moment it exists, so a retry reads the link instead of polling the spent container.
  await SocialPost.updateOne({ _id: post._id }, { $set: { remoteId: mediaId, platformPostId: mediaId } });
  const url = await withToken(acc, deps.tokens, (t) => igPermalink(deps.http, t, mediaId));
  return { state: 'published', url, postId: mediaId };
}

export async function pollFacebook(post: Post, acc: Account, deps: MetaStepDeps): Promise<MetaPoll> {
  const id = post.remoteId ?? '';
  const r = await withToken(acc, deps.tokens, (t) => fbVideoStatus(deps.http, t, id));
  return r.state === 'published' ? { ...r, postId: id } : r;
}
