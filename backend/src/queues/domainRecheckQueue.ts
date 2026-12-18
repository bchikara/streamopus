import Queue from 'bull';
import { recheckDomains } from '../services/domainRecheck';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Verified custom and SSO domains are read again (services/domainRecheck.ts):
 * an hourly Bull repeatable pass takes the domains whose last check is 6
 * hours old. Repeatable, so with several servers each pass runs once.
 */

export const DOMAIN_RECHECK_EVERY_MS = 60 * 60_000;

export const domainRecheckQueue = new Queue('domain-recheck', { redis: redisOptions() });
const watch = monitorQueue(domainRecheckQueue);

workOn(domainRecheckQueue).process(watch(async () => recheckDomains()));

domainRecheckQueue.on('failed', (_job, err) => logger.error('Domain re-check pass failed', { error: err.message }));
domainRecheckQueue.on('error', (error) => logger.error('Domain re-check queue error', error));

export async function startDomainRecheck(): Promise<void> {
  await domainRecheckQueue.add({}, { repeat: { every: DOMAIN_RECHECK_EVERY_MS }, jobId: 'domain-recheck-sweep', attempts: 2, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 20, removeOnFail: 50 });
}
