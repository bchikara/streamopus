import { SocialPost, type ISocialPost } from '../../models/SocialPost';
import { notify } from '../notify';
import { logger } from '../../utils/logger';
import { markAccountLost } from './accountLoss';
import { PLATFORM_NAME } from './types';
import type { FailureKind } from './retryPlan';

/**
 * What happens to a post that cannot go out right now, in one place so no
 * path ends silently (Buffer and Later: a red "Failed" on the post with the
 * platform's reason, an email, one click to fix it):
 * - lost access: the post is HELD (kept in the queue, never retried against
 *   the platform) and the account is marked for reconnecting, which alerts
 *   its people once; reconnecting releases it (reconnectRelease.ts);
 * - a refusal or a give-up: the post FAILS with the platform's reason in
 *   plain words, and its author gets an inbox line and an email
 *   (kind post_failed, on by default, off in Settings > Notifications).
 */

const KEEP_MS = 400 * 86_400_000;
const ACTIVE = ['scheduled', 'waiting', 'uploading', 'processing'];

/** The line on a held post: what to do, and that nothing is lost. */
export const heldLine = (platform: ISocialPost['platform']): string => `Waiting for you to reconnect ${PLATFORM_NAME[platform]}. It stays in the queue and goes out once you do.`;

/**
 * Holds the post until its account is reconnected. An upload that had not
 * finished waits to start again (YouTube continues its saved session); one
 * the platform already has keeps `processing` and its checks resume.
 */
export async function holdForReconnect(post: ISocialPost, reason: string, code = 'reconnect'): Promise<null> {
  const status = post.status === 'processing' ? 'processing' : 'waiting';
  await SocialPost.updateOne(
    { _id: post._id, status: { $in: ACTIVE } },
    { $set: { status, hold: 'reconnect', error: heldLine(post.platform), failure: { kind: 'reconnect', code: code.slice(0, 80), at: new Date() } }, $unset: { nextTryAt: 1 } },
  );
  await markAccountLost(post.accountId, reason);
  return null;
}

/** Ends the post as failed with the reason in plain words, and tells its author. */
export async function failPost(post: ISocialPost, message: string, kind: FailureKind | 'other' = 'other', code = ''): Promise<void> {
  await SocialPost.updateOne(
    { _id: post._id },
    {
      $set: { status: 'failed', error: message, purgeAt: new Date(Date.now() + KEEP_MS), failure: { kind, ...(code ? { code: code.slice(0, 80) } : {}), at: new Date() } },
      $unset: { sessionSealed: 1, hold: 1, nextTryAt: 1 },
    },
  );
  await tellFailed(post, message);
}

async function tellFailed(post: ISocialPost, message: string): Promise<void> {
  try {
    const platform = PLATFORM_NAME[post.platform];
    const what = post.publisher?.auto ? 'Your autopilot post' : post.scheduledAt ? 'Your scheduled post' : 'Your post';
    await notify(String(post.userId), 'post_failed', {
      title: `${what} to ${platform} did not go out: ${post.source.name}`.slice(0, 200),
      body: `${message} Open it in Publish to change it or press Try again.`,
      link: `/dashboard/publish?post=${String(post._id)}`,
      // One line per turn that failed: a Try again that fails again tells again.
      dedupeKey: `post_failed:${String(post._id)}:${post.jobSeq}`,
    });
  } catch (error) {
    logger.warn('Post failure notice not sent', { postId: String(post._id), error: (error as Error).message });
  }
}
