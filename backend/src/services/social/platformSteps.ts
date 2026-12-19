import { SocialAccount, type ISocialAccount } from '../../models/SocialAccount';
import { SocialPost, type ISocialPost } from '../../models/SocialPost';
import { getSmallObject } from '../r2Service';
import { open, seal } from '../../utils/secretBox';
import { socialConfig } from './config';
import { checkTiktok, withChapters, type TiktokFields, type YoutubeFields } from './postRules';
import { canAfford, pacificDay, uploadCost } from './quota';
import { mongoQuotaStore } from './quotaStore';
import { isShort, storageReader, type PublishSource } from './sources';
import { accessToken, withToken, type TokenDeps } from './tokens';
import type { ReadRange } from './types';
import { YT_UNITS, setThumbnail, youtubeLink, youtubeProcessing } from './youtubeApi';
import { resumableUpload, type UploadDeps } from './youtubeUpload';
import { sendCaptions } from './youtubeCaptions';
import { creatorInfo, initUpload, publishStatus, uploadChunks } from './tiktokApi';
import { recentDirectPosts, tiktokCapPlan } from './tiktokQuota';
import { SocialError, type Http } from './types';
import { youtubeChapters } from '../metadata/metadataDraft';
import type { MediaUrlFor } from './mediaUrl';

/**
 * The YouTube and TikTok half of one post: upload (YouTube resumable, TikTok
 * chunked) and the status check after it. Instagram/Facebook are in
 * metaSteps.ts, LinkedIn/X in lxSteps.ts; each is one adapter in
 * platformRegistry.ts. runPost.ts decides when each runs and what a failure
 * means.
 */

type Post = ISocialPost;
type Account = ISocialAccount;

/** `read`: how the file is read (default: stored ranges, sources.ts storageReader); checks pass their own bytes. */
export interface StepDeps { http: Http; tokens: TokenDeps; mediaUrl?: MediaUrlFor; read?: (key: string) => ReadRange }

const THUMB_MAX = 2 * 1024 * 1024;
const thumbType = (key: string): string => (/\.png$/i.test(key) ? 'image/png' : 'image/jpeg');

/** Saves progress while the post is still uploading; false means it was cancelled meanwhile. */
async function progress(postId: unknown, sent: number, total: number): Promise<boolean> {
  const r = await SocialPost.updateOne({ _id: postId, status: 'uploading' }, { $set: { progress: total ? Math.min(1, sent / total) : 0 } });
  return r.matchedCount > 0;
}

function uploadDeps(post: Post, acc: Account, src: PublishSource, deps: StepDeps): UploadDeps {
  let cancelled = false;
  return {
    http: deps.http,
    token: () => accessToken(acc, deps.tokens),
    read: (deps.read ?? storageReader)(src.key),
    onProgress: async (sent, total) => { if (!(await progress(post._id, sent, total))) cancelled = true; },
    stopped: () => cancelled,
  };
}

/** The thumbnail, when asked for and there is a cover: a note when YouTube would not take it. */
async function youtubeThumbnail(post: Post, acc: Account, src: PublishSource, videoId: string, deps: StepDeps): Promise<string | null> {
  if (!post.youtube?.thumbnail || !src.thumbnailKey) return null;
  const image = await getSmallObject(src.thumbnailKey, THUMB_MAX);
  if (!image) return 'The thumbnail was not set: the cover is missing or over 2 MB.';
  const r = await withToken(acc, deps.tokens, (t) => setThumbnail(deps.http, t, videoId, image, thumbType(src.thumbnailKey ?? '')));
  await mongoQuotaStore.add(pacificDay(Date.now()), YT_UNITS.thumbnail);
  return r.ok ? null : r.note;
}

export async function uploadYoutube(post: Post, acc: Account, src: PublishSource, deps: StepDeps): Promise<void> {
  const cfg = socialConfig().youtube;
  const fields = post.youtube as YoutubeFields & { publishAt?: string };
  const cost = uploadCost(cfg.uploadUnits, Boolean(fields.thumbnail && src.thumbnailKey), fields.captions?.length ?? 0);
  const sealed = (await SocialPost.findById(post._id).select('+sessionSealed').lean<{ sessionSealed?: string }>())?.sessionSealed;
  if (!sealed) {
    const afford = await canAfford(mongoQuotaStore, cfg.dailyQuota, cost);
    if (!afford.ok) throw Object.assign(new SocialError('quota', "YouTube's daily limit for Cue is used up. Cue will try again after midnight Pacific time."), { retryAt: afford.retryAt });
  }
  const description = fields.chapters ? withChapters(fields.description, chapterLines(src)) : fields.description;
  const videoId = await resumableUpload(uploadDeps(post, acc, src, deps), {
    meta: { title: fields.title, description, tags: fields.tags, categoryId: fields.categoryId, privacy: fields.privacy, madeForKids: fields.madeForKids, publishAt: fields.publishAt, aiGenerated: fields.aiGenerated === true,
      paidPartnership: fields.paidPartnership === true },
    total: src.size, contentType: src.contentType, session: sealed ? open(sealed, 'platform-tokens') : undefined,
    saveSession: async (uri) => {
      if (uri) await mongoQuotaStore.add(pacificDay(Date.now()), cfg.uploadUnits);
      await SocialPost.updateOne({ _id: post._id }, uri ? { $set: { sessionSealed: seal(uri, 'platform-tokens') }, $inc: { quotaUnits: cfg.uploadUnits } } : { $unset: { sessionSealed: 1 } });
    },
  });
  const note = await youtubeThumbnail(post, acc, src, videoId, deps).catch((e: Error) => `The thumbnail was not set. ${e.message}`);
  const captions = await sendCaptions(post, acc, src, videoId, deps).catch((e: Error) => `The captions were not added. ${e.message}`);
  const notes = [note, captions].filter((n): n is string => Boolean(n));
  await SocialPost.updateOne({ _id: post._id }, {
    $set: { status: 'processing', remoteId: videoId, url: youtubeLink(videoId, isShort(src)), progress: 1, processingAt: new Date() },
    $unset: { sessionSealed: 1, error: 1 }, ...(notes.length ? { $push: { notes: { $each: notes } } } : {}),
  });
}

const chapterLines = (src: PublishSource): string => youtubeChapters(src.chapters.map((c) => ({ startSec: c.start, title: c.title })), src.durationSec);

export async function uploadTiktok(post: Post, acc: Account, src: PublishSource, deps: StepDeps): Promise<void> {
  const fields = post.tiktok as TiktokFields;
  const audited = socialConfig().tiktok.audited;
  let direct: Parameters<typeof initUpload>[3] = null;
  if (fields.mode === 'direct') {
    const room = tiktokCapPlan(await recentDirectPosts(String(acc._id)));
    if (!room.ok) throw room.error;
    const info = await withToken(acc, deps.tokens, (t) => creatorInfo(deps.http, t));
    if (info.username && info.username !== acc.handle) await SocialAccount.updateOne({ _id: acc._id }, { $set: { handle: info.username } });
    const checked = checkTiktok(fields, audited, info.privacyOptions);
    if (!checked.ok) throw new SocialError('fatal', checked.errors[0]);
    if (info.maxDurationSec && (src.durationSec ?? 0) > info.maxDurationSec) throw new SocialError('fatal', `TikTok lets this account post videos up to ${Math.floor(info.maxDurationSec / 60)} minutes.`);
    direct = { caption: fields.caption, privacy: checked.value.privacy, disableComment: fields.disableComment || info.commentDisabled, disableDuet: fields.disableDuet || info.duetDisabled, disableStitch: fields.disableStitch || info.stitchDisabled, aiGenerated: fields.aiGenerated === true,
      paidPartnership: fields.paidPartnership === true };
  }
  const started = await withToken(acc, deps.tokens, (t) => initUpload(deps.http, t, src.size, direct));
  await SocialPost.updateOne({ _id: post._id }, { $set: { remoteId: started.publishId } });
  let cancelled = false;
  await uploadChunks(deps.http, started.uploadUrl, src.size, src.contentType, (deps.read ?? storageReader)(src.key), async (sent) => {
    if (cancelled || !(await progress(post._id, sent, src.size))) { cancelled = true; throw new SocialError('fatal', 'The post was cancelled.'); }
  });
  await SocialPost.updateOne({ _id: post._id }, { $set: { status: 'processing', progress: 1, processingAt: new Date() }, $unset: { error: 1 } });
}

/** What an adapter's poll found. `postId`: the platform's id of the posted video or post, kept as platformPostId for reading its results later. */
export type PollResult =
  | { state: 'processing'; retryInMs?: number; note?: string }
  | { state: 'published'; url?: string; postId?: string }
  | { state: 'inbox' }
  | { state: 'failed'; message: string };

export async function pollYoutube(post: Post, acc: Account, deps: StepDeps): Promise<PollResult> {
  const r = await withToken(acc, deps.tokens, (t) => youtubeProcessing(deps.http, t, post.remoteId ?? ''));
  await mongoQuotaStore.add(pacificDay(Date.now()), YT_UNITS.videosList);
  if (r.state === 'done') return { state: 'published', url: post.url, postId: post.remoteId };
  return r.state === 'failed' ? { state: 'failed', message: r.message } : { state: 'processing' };
}

export async function pollTiktok(post: Post, acc: Account, deps: StepDeps): Promise<PollResult> {
  const r = await withToken(acc, deps.tokens, (t) => publishStatus(deps.http, t, post.remoteId ?? ''));
  if (r.state === 'published') return { state: 'published', url: r.postId && acc.handle ? `https://www.tiktok.com/@${acc.handle}/video/${r.postId}` : undefined, postId: r.postId };
  return r;
}
