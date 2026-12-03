import Queue from 'bull';
import { Podcast, PodcastEpisode } from '../models/Podcast';
import { prepareEpisode } from '../services/podcast/episodeMedia';
import { dueAction, publishJobId } from '../services/podcast/schedule';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Podcast work: `prepare` stores an episode's files (services/podcast/episodeMedia.ts),
 * `publish` is a delayed job that wakes at a scheduled episode's time and
 * marks it published. The job id carries the time, so a moved schedule makes
 * a new job and the old one finds nothing to do (schedule.ts dueAction). The
 * feed also shows a scheduled episode whose time passed, so a lost job only
 * delays the "published" label, never the episode.
 */

export type PodcastJob = { kind: 'prepare'; episodeId: string } | { kind: 'publish'; episodeId: string; at: number };

export const podcastQueue = new Queue<PodcastJob>('podcast', {
  redis: redisOptions(),
  settings: { lockDuration: 120_000, stalledInterval: 60_000, maxStalledCount: 2 },
});
const watch = monitorQueue(podcastQueue);

export function enqueuePrepare(episodeId: string): Promise<unknown> {
  return podcastQueue.add({ kind: 'prepare', episodeId }, { jobId: `podcast-prepare-${episodeId}-${Date.now()}`, attempts: 1, removeOnComplete: 100, removeOnFail: 100 });
}

/** A job that publishes the episode at `at` (Bull's delayed jobs). */
export function enqueuePublish(episodeId: string, at: Date, delayMs: number): Promise<unknown> {
  return podcastQueue.add({ kind: 'publish', episodeId, at: at.getTime() }, {
    jobId: publishJobId(episodeId, at), delay: Math.max(0, delayMs), attempts: 3, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: 100, removeOnFail: 100,
  });
}

async function publishDue(episodeId: string, at: number): Promise<void> {
  const ep = await PodcastEpisode.findById(episodeId).select('status publishAt podcastId media.state').lean<{ status: 'draft' | 'scheduled' | 'published'; publishAt?: Date; podcastId: unknown; media?: { state?: string } }>();
  if (!ep) return;
  if (dueAction({ status: ep.status, publishAt: ep.publishAt, mediaReady: ep.media?.state === 'ready' }, at) === 'skip') return;
  await PodcastEpisode.updateOne({ _id: episodeId, status: 'scheduled', publishAt: new Date(at) }, { $set: { status: 'published', publishedAt: new Date(at) } });
  await Podcast.updateOne({ _id: ep.podcastId }, { $set: { updatedAt: new Date() } });
}

workOn(podcastQueue).process(2, watch(async (job) => {
  if (job.data.kind === 'prepare') await prepareEpisode(job.data.episodeId);
  else await publishDue(job.data.episodeId, job.data.at);
}));

podcastQueue.on('failed', (job, err) => {
  logger.error('Podcast job failed', { kind: job?.data?.kind, episodeId: job?.data?.episodeId, attempt: job?.attemptsMade, error: err.message });
});

podcastQueue.on('error', (error) => { logger.error('Podcast queue error', error); });
