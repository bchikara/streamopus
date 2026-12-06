import Queue from 'bull';
import { fillAllSeries } from '../services/series/occurrences';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Repeating bookings (services/series/occurrences.ts): an hourly Bull
 * repeatable pass keeps the next dates of every active series made as real
 * sessions, so each has its join link and reminders well ahead. Repeatable,
 * so with several servers each pass still runs once; making a date is
 * idempotent anyway (unique series + index).
 */

export const SERIES_FILL_EVERY_MS = 60 * 60_000;

export const seriesQueue = new Queue('session-series', { redis: redisOptions() });
const watch = monitorQueue(seriesQueue);

workOn(seriesQueue).process(watch(async () => {
  const r = await fillAllSeries();
  if (r.made) logger.info('Series dates made', { ...r });
  return r;
}));

seriesQueue.on('failed', (_job, err) => logger.error('Series pass failed', { error: err.message }));
seriesQueue.on('error', (error) => logger.error('Series queue error', error));

export async function startSeriesFill(): Promise<void> {
  await seriesQueue.add({}, { repeat: { every: SERIES_FILL_EVERY_MS }, jobId: 'session-series-fill', attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 10, removeOnFail: 20 });
}
