import Queue from 'bull';
import { env } from '../config/env';
import { backupDatabase } from '../services/backup';
import { logger } from '../utils/logger';

/**
 * The daily database backup, at 03:00 UTC, when BACKUP_ENABLED is on. A Bull
 * repeatable job, so with several servers it still runs once a day; a failure
 * is logged as an error (and reported to Sentry when monitoring is on).
 */

export const backupQueue = new Queue('db-backup', { redis: { host: env.REDIS_HOST, port: env.REDIS_PORT } });

backupQueue.process(async () => backupDatabase());
backupQueue.on('failed', (_job, err) => logger.error('Database backup failed', err));

export async function startDailyBackup(): Promise<void> {
  if (!env.BACKUP_ENABLED) return;
  await backupQueue.add({}, { repeat: { cron: '0 3 * * *', tz: 'UTC' }, jobId: 'daily-db-backup', attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 10 });
  logger.info('Daily database backup scheduled (03:00 UTC)');
}
