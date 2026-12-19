import Queue from 'bull';
import { env } from '../config/env';
import { sweepPackImports } from '../services/packs/sweep';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Show pack imports that expired without "Add to my themes"
 * (services/packs/sweep.ts): an hourly Bull repeatable pass removes their
 * rows and stored files. Repeatable, so with several servers each pass still
 * runs once. Only scheduled when imports are on (PACK_CONTENT_ORIGIN).
 */

export const PACK_SWEEP_EVERY_MS = 60 * 60_000;

export const packSweepQueue = new Queue('pack-sweep', { redis: redisOptions() });
const watch = monitorQueue(packSweepQueue);

workOn(packSweepQueue).process(watch(async () => {
  const r = await sweepPackImports();
  if (r.versions || r.packs || r.files) logger.info('Expired pack imports swept', { ...r });
  return r;
}));

packSweepQueue.on('failed', (_job, err) => logger.error('Pack import sweep failed', { error: err.message }));
packSweepQueue.on('error', (error) => logger.error('Pack sweep queue error', error));

export async function startPackSweep(): Promise<void> {
  if (!env.PACK_CONTENT_ORIGIN) return;
  await packSweepQueue.add({}, { repeat: { every: PACK_SWEEP_EVERY_MS }, jobId: 'pack-import-sweep', attempts: 2, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 10, removeOnFail: 20 });
}
