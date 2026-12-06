import Queue from 'bull';
import { purgeExpired } from '../services/trash/purge';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * The Trash's clock (utils/trashRules.ts): an hourly Bull repeatable pass
 * deletes forever whatever went into the Trash more than 30 days ago, through
 * the same purges as "Delete forever" (services/trash/purge.ts). Repeatable,
 * so with several servers each pass still runs once; a pass that throws is
 * tried again, and an item that fails is logged and retried next pass.
 */

export const TRASH_SWEEP_EVERY_MS = 60 * 60_000;

export const trashQueue = new Queue('trash-purge', { redis: redisOptions() });
const watch = monitorQueue(trashQueue);

workOn(trashQueue).process(watch(async () => purgeExpired()));

trashQueue.on('failed', (_job, err) => logger.error('Trash purge pass failed', { error: err.message }));
trashQueue.on('error', (error) => logger.error('Trash queue error', error));

export async function startTrashSweep(): Promise<void> {
  await trashQueue.add({}, { repeat: { every: TRASH_SWEEP_EVERY_MS }, jobId: 'trash-purge-sweep', attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 20, removeOnFail: 50 });
}
