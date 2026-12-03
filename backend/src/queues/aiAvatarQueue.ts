import Queue from 'bull';
import { trainTurn } from '../services/aiAvatar/avatars';
import { TURN_MS, renderTurn } from '../services/aiAvatar/render';
import { monitorQueue } from '../services/monitoring/jobs';
import { logger } from '../utils/logger';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * AI avatar work (services/aiAvatar/): one turn per job. A `render` job
 * starts or checks a video; a `train` job checks an own avatar's training.
 * While the answer is 'again' the next turn is queued with a delay, so a
 * render that takes 20 minutes, or a training that takes hours, never holds
 * a worker. The database row is the lock, so a turn that runs twice does the
 * work once; a first job uses the row id as its job id, so asking twice
 * queues it once.
 */

export interface AiAvatarJob { kind: 'render' | 'train'; id: string }

const TRAIN_TURN_MS = 60_000;

export const aiAvatarQueue = new Queue<AiAvatarJob>('ai-avatar', {
  redis: redisOptions(),
  settings: { lockDuration: 120_000, stalledInterval: 30_000, maxStalledCount: 3 },
});
const watch = monitorQueue(aiAvatarQueue);

const OPTS = { attempts: 3, backoff: { type: 'exponential', delay: 10_000 }, removeOnComplete: 200, removeOnFail: 200 };

export function enqueueAvatarRender(id: string): Promise<unknown> {
  return aiAvatarQueue.add({ kind: 'render', id }, { ...OPTS, jobId: `render-${id}` });
}

export function enqueueAvatarTraining(id: string): Promise<unknown> {
  return aiAvatarQueue.add({ kind: 'train', id }, { ...OPTS, jobId: `train-${id}`, delay: TRAIN_TURN_MS });
}

function nextTurn(job: AiAvatarJob): Promise<unknown> {
  const delay = job.kind === 'render' ? TURN_MS : TRAIN_TURN_MS;
  return aiAvatarQueue.add(job, { ...OPTS, jobId: `${job.kind}-${job.id}-${Date.now()}`, delay });
}

workOn(aiAvatarQueue).process(2, watch(async (job) => {
  const { kind, id } = job.data;
  const answer = kind === 'train' ? await trainTurn(id) : await renderTurn(id);
  if (answer === 'again') await nextTurn(job.data);
}));

aiAvatarQueue.on('failed', (job, err) => {
  logger.error('AI avatar job failed', { kind: job?.data?.kind, id: job?.data?.id, error: err.message });
});

aiAvatarQueue.on('error', (error) => {
  logger.error('AI avatar queue error', error);
});
