import { SocialPost, type ISocialPost } from '../../models/SocialPost';
import type { ISocialAccount } from '../../models/SocialAccount';
import { socialConfig } from './config';
import { createPost, finalizeVideo, initializeVideo, linkedinPostUrl, personUrn, uploadVideoParts, videoStatus } from './linkedinApi';
import { appendMedia, createTweet, finalizeMedia, initMedia, mediaStatus, xPostUrl } from './xApi';
import { lxSourceProblem, type LinkedinFields, type XFields } from './lxRules';
import { storageReader, type PublishSource } from './sources';
import { withToken } from './tokens';
import type { StepDeps, PollResult } from './platformSteps';
import { SocialError } from './types';

/**
 * The platform half of a LinkedIn or X post (runPost.ts decides when each
 * runs and what a failure means):
 * - LinkedIn: initialize the video upload for the author (member or Company
 *   Page), PUT each range, finalize; then, once LinkedIn says the video is
 *   AVAILABLE, create the post with it.
 * - X: INIT, APPEND chunks, FINALIZE; then, once STATUS says succeeded,
 *   post it (and the thread parts, each as a reply).
 * The post's link is saved the moment it exists, so a later failure never
 * posts it twice.
 */

type Post = ISocialPost;
type Account = ISocialAccount;

async function progress(postId: unknown, sent: number, total: number): Promise<boolean> {
  const r = await SocialPost.updateOne({ _id: postId, status: 'uploading' }, { $set: { progress: total ? Math.min(1, sent / total) : 0 } });
  return r.matchedCount > 0;
}

function onProgress(postId: unknown, total: number): (sent: number) => Promise<void> {
  return async (sent) => {
    if (!(await progress(postId, sent, total))) throw new SocialError('fatal', 'The post was cancelled.');
  };
}

const uploaded = (postId: unknown) => SocialPost.updateOne({ _id: postId }, { $set: { status: 'processing', progress: 1, processingAt: new Date() }, $unset: { error: 1 } });

const authorOf = (fields: LinkedinFields, acc: Account): string => (fields.author && fields.author !== 'member' ? fields.author : personUrn(acc.externalId));

export async function uploadLinkedin(post: Post, acc: Account, src: PublishSource, deps: StepDeps): Promise<void> {
  const problem = lxSourceProblem('linkedin', src);
  if (problem) throw new SocialError('fatal', problem);
  const fields = post.linkedin as LinkedinFields;
  const version = socialConfig().linkedin.apiVersion;
  const up = await withToken(acc, deps.tokens, (t) => initializeVideo(deps.http, t, version, authorOf(fields, acc), src.size));
  await SocialPost.updateOne({ _id: post._id }, { $set: { remoteId: up.video } });
  const etags = await withToken(acc, deps.tokens, (t) => uploadVideoParts(deps.http, t, up, (deps.read ?? storageReader)(src.key), onProgress(post._id, src.size)));
  await withToken(acc, deps.tokens, (t) => finalizeVideo(deps.http, t, version, up, etags));
  await uploaded(post._id);
}

export async function uploadX(post: Post, acc: Account, src: PublishSource, deps: StepDeps): Promise<void> {
  const problem = lxSourceProblem('x', src);
  if (problem) throw new SocialError('fatal', problem);
  const mediaId = await withToken(acc, deps.tokens, (t) => initMedia(deps.http, t, src.size, src.contentType));
  await SocialPost.updateOne({ _id: post._id }, { $set: { remoteId: mediaId } });
  await withToken(acc, deps.tokens, (t) => appendMedia(deps.http, t, mediaId, src.size, (deps.read ?? storageReader)(src.key), onProgress(post._id, src.size)));
  const state = await withToken(acc, deps.tokens, (t) => finalizeMedia(deps.http, t, mediaId));
  if (state.state === 'failed') throw new SocialError('fatal', state.message);
  await uploaded(post._id);
}

/** The post id saved with the link (older posts: read back from the link), so a retry still hands runPost the id for results. */
const savedId = (post: Post, from: RegExp): string | undefined => post.platformPostId || from.exec(post.url ?? '')?.[1] || undefined;
const LI_URN_IN_URL = /\/feed\/update\/(urn:li:(?:share|ugcPost):\d+)/;
const X_ID_IN_URL = /\/status\/(\d+)/;

export async function pollLinkedin(post: Post, acc: Account, deps: StepDeps): Promise<PollResult> {
  if (post.url) return { state: 'published', url: post.url, postId: savedId(post, LI_URN_IN_URL) };
  const version = socialConfig().linkedin.apiVersion;
  const video = post.remoteId ?? '';
  const v = await withToken(acc, deps.tokens, (t) => videoStatus(deps.http, t, version, video));
  if (v.state !== 'available') return v.state === 'failed' ? v : { state: 'processing' };
  const fields = post.linkedin as LinkedinFields;
  const urn = await withToken(acc, deps.tokens, (t) => createPost(deps.http, t, version, { author: authorOf(fields, acc), commentary: fields.commentary, video, title: fields.title }));
  const url = linkedinPostUrl(urn);
  await SocialPost.updateOne({ _id: post._id }, { $set: { url, platformPostId: urn } });
  return { state: 'published', url, postId: urn };
}

/** The thread parts after the main post; one that fails stops the rest and becomes a note. */
async function postThread(post: Post, acc: Account, deps: StepDeps, firstId: string, parts: string[]): Promise<void> {
  let replyTo = firstId;
  for (const [i, text] of parts.entries()) {
    try {
      replyTo = await withToken(acc, deps.tokens, (t) => createTweet(deps.http, t, { text, replyTo }));
    } catch (error) {
      await SocialPost.updateOne({ _id: post._id }, { $push: { notes: `Part ${i + 2} of the thread was not posted. ${(error as Error).message}` } });
      return;
    }
  }
}

export async function pollX(post: Post, acc: Account, deps: StepDeps): Promise<PollResult> {
  if (post.url) return { state: 'published', url: post.url, postId: savedId(post, X_ID_IN_URL) };
  const mediaId = post.remoteId ?? '';
  const m = await withToken(acc, deps.tokens, (t) => mediaStatus(deps.http, t, mediaId));
  if (m.state !== 'ready') return m.state === 'failed' ? m : { state: 'processing' };
  const fields = post.x as XFields;
  const id = await withToken(acc, deps.tokens, (t) => createTweet(deps.http, t, { text: fields.text, mediaId, madeWithAi: fields.aiGenerated === true }));
  const url = xPostUrl(acc.handle, id);
  await SocialPost.updateOne({ _id: post._id }, { $set: { url, platformPostId: id } });
  if (fields.thread?.length) await postThread(post, acc, deps, id, fields.thread);
  return { state: 'published', url, postId: id };
}
