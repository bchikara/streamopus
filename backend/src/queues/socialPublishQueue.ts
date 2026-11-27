import Queue from 'bull';
import { env } from '../config/env';
import { SocialPost } from '../models/SocialPost';
import { runPost } from '../services/social/runPost';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';

/**
 * Publishing to YouTube and TikTok (services/social/runPost.ts). Each job is
 * one turn of a post; the turn says how long until the next one (the chosen
 * time, a retry wait, the quota reset, or the next status check) and a new
 * delayed job is queued for it. Jobs are named after the post and its
 * `jobSeq`, so queuing the same turn twice (boot recovery) does nothing.
 */

export interface SocialPublishJob { postId: string }

export const socialPublishQueue = new Queue<SocialPublishJob>('social-publish', {
  redis: { host: env.REDIS_HOST, port: env.REDIS_PORT },
  // An upload of a long video can take a while between progress writes; the lock is renewed while it runs.
  settings: { lockDuration: 120_000, stalledInterval: 60_000, maxStalledCount: 2 },
});

/** Queues the post's next turn after `delayMs`. */
export async function enqueuePost(postId: string, delayMs = 0): Promise<void> {
  const row = await SocialPost.findOneAndUpdate({ _id: postId }, { $inc: { jobSeq: 1 } }, { new: true }).select('jobSeq').lean<{ jobSeq: number }>();
  if (!row) return;
  await socialPublishQueue.add({ postId }, { jobId: `social-${postId}-${row.jobSeq}`, delay: Math.max(0, Math.round(delayMs)), attempts: 1, removeOnComplete: 200, removeOnFail: 200 });
}

/** Drops a post's waiting turn (cancelled or rescheduled). */
export async function dropPostJob(postId: string, jobSeq: number): Promise<void> {
  const job = await socialPublishQueue.getJob(`social-${postId}-${jobSeq}`).catch(() => null);
  if (job && !(await job.isActive().catch(() => false))) await job.remove().catch(() => undefined);
}

const watch = monitorQueue(socialPublishQueue);

socialPublishQueue.process(2, watch(async (job) => {
  const next = await runPost(job.data.postId);
  if (next !== null) await enqueuePost(job.data.postId, next);
}));

socialPublishQueue.on('failed', (job, err) => {
  logger.error('Social publish job failed', { postId: job?.data?.postId, error: err.message });
});

socialPublishQueue.on('error', (error) => {
  logger.error('Social publish queue error', error);
});

/** After a restart: every post still on its way gets its turn back (a turn already queued is not doubled). */
export async function recoverSocialPosts(): Promise<void> {
  const rows = await SocialPost.find({ status: { $in: ['scheduled', 'waiting', 'uploading', 'processing'] } }).select('_id jobSeq').lean<Array<{ _id: unknown; jobSeq: number }>>();
  for (const r of rows) {
    const id = String(r._id);
    const job = await socialPublishQueue.getJob(`social-${id}-${r.jobSeq}`).catch(() => null);
    const state = job ? await job.getState().catch(() => 'unknown') : 'missing';
    if (state === 'missing' || state === 'completed' || state === 'failed') await enqueuePost(id, 0).catch((e: Error) => logger.warn('Social post recovery failed', { postId: id, error: e.message }));
  }
}
