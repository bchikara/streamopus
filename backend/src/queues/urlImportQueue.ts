import Queue from 'bull';
import { importGaveUp, runUrlImport } from '../services/urlImport/runImport';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Imports from a link (services/urlImport/runImport.ts): the server downloads
 * the file, then it goes through the same processing as an upload. Run once:
 * a failed download says why on the import row and the person tries again.
 */

export interface UrlImportJob { importId: string }

export const urlImportQueue = new Queue<UrlImportJob>('url-import', {
  redis: redisOptions(),
  settings: { lockDuration: 60_000, stalledInterval: 30_000, maxStalledCount: 1 },
});
const watch = monitorQueue(urlImportQueue);

export function enqueueUrlImport(importId: string): Promise<unknown> {
  return urlImportQueue.add({ importId }, { jobId: `url-import-${importId}`, attempts: 1, removeOnComplete: 200, removeOnFail: 200 });
}

workOn(urlImportQueue).process(2, watch(async (job) => {
  await runUrlImport(job.data.importId);
}));

urlImportQueue.on('failed', (job, err) => {
  logger.error('Url import job failed', { importId: job?.data?.importId, error: err.message });
  if (job) void importGaveUp(job.data.importId, err.message).catch(() => undefined);
});

urlImportQueue.on('error', (error) => {
  logger.error('Url import queue error', error);
});
