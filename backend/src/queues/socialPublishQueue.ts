import Queue from 'bull';
import { env } from '../config/env';
import { SocialPost } from '../models/SocialPost';
import { runPost } from '../services/social/runPost';
import { startDelayMs } from '../services/social/adapters';
import { platforms } from '../services/social/platformRegistry';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Publishing to YouTube and TikTok (services/social/runPost.ts). Each job is
 * one turn of a post; the turn says how long until the next one (the chosen
 * time, a retry wait, the quota reset, or the next status check) and a new
 * delayed job is queued for it. Jobs are named after the post and its
 * `jobSeq`, so queuing the same turn twice (boot recovery) does nothing,
 * and a job whose `seq` is no longer the post's (it was moved, edited or
 * cancelled while the job could not be removed) does nothing either.
 */

export interface SocialPublishJob { postId: string; seq?: number }

export const socialPublishQueue = new Queue<SocialPublishJob>('social-publish', {
  redis: redisOptions(),
  prefix: env.SOCIAL_QUEUE_PREFIX,
  // An upload of a long video can take a while between progress writes; the lock is renewed while it runs.
  settings: { lockDuration: 120_000, stalledInterval: 60_000, maxStalledCount: 2 },
});

/** Queues the post's next turn after `delayMs`. */
export async function enqueuePost(postId: string, delayMs = 0): Promise<void> {
  const row = await SocialPost.findOneAndUpdate({ _id: postId }, { $inc: { jobSeq: 1 } }, { new: true }).select('jobSeq').lean<{ jobSeq: number }>();
  if (!row) return;
  await socialPublishQueue.add({ postId, seq: row.jobSeq }, { jobId: `social-${postId}-${row.jobSeq}`, delay: Math.max(0, Math.round(delayMs)), attempts: 1, removeOnComplete: 200, removeOnFail: 200 });
}

/** Drops a post's waiting turn (cancelled or rescheduled). */
export async function dropPostJob(postId: string, jobSeq: number): Promise<void> {
  const job = await socialPublishQueue.getJob(`social-${postId}-${jobSeq}`).catch(() => null);
  if (job && !(await job.isActive().catch(() => false))) await job.remove().catch(() => undefined);
}

const watch = monitorQueue(socialPublishQueue);

/** Whether this job is still the post's current turn (an old one left behind after a move does nothing). */
export async function isCurrentTurn(job: SocialPublishJob): Promise<boolean> {
  if (job.seq === undefined) return true;
  const row = await SocialPost.findById(job.postId).select('jobSeq').lean<{ jobSeq: number }>();
  return Boolean(row && row.jobSeq === job.seq);
}

// SOCIAL_PUBLISH_CONCURRENCY turns per worker (default 8); the platforms' own caps are kept per upload (services/social/publishSlots.ts).
workOn(socialPublishQueue).process(env.SOCIAL_PUBLISH_CONCURRENCY, watch(async (job) => {
  if (!(await isCurrentTurn(job.data))) return;
  const next = await runPost(job.data.postId);
  if (next !== null) await enqueuePost(job.data.postId, next);
}));

socialPublishQueue.on('failed', (job, err) => {
  logger.error('Social publish job failed', { postId: job?.data?.postId, error: err.message });
});

socialPublishQueue.on('error', (error) => {
  logger.error('Social publish queue error', error);
});

/**
 * After a restart: every post still on its way gets its turn back (a turn
 * already queued is not doubled). A scheduled post is queued for its own
 * time, not at once, so recovery never sends anything early.
 */
export async function recoverSocialPosts(): Promise<void> {
  const rows = await SocialPost.find({ status: { $in: ['scheduled', 'waiting', 'uploading', 'processing'] } });
  for (const r of rows) {
    const id = String(r._id);
    const job = await socialPublishQueue.getJob(`social-${id}-${r.jobSeq}`).catch(() => null);
    const state = job ? await job.getState().catch(() => 'unknown') : 'missing';
    if (state !== 'missing' && state !== 'completed' && state !== 'failed') continue;
    const delay = r.status === 'scheduled' ? startDelayMs(r, platforms.get(r.platform)) : 0;
    await enqueuePost(id, delay).catch((e: Error) => logger.warn('Social post recovery failed', { postId: id, error: e.message }));
  }
}
