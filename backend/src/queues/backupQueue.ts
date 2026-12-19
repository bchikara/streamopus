import Queue from 'bull';
import { env } from '../config/env';
import { backupDatabase, verifyLatestBackup } from '../services/backup';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * The daily database backup, at 03:00 UTC, and the weekly restore check
 * (Sundays 04:30 UTC: restore the newest backup into a scratch database and
 * compare it, services/backup verifyLatestBackup), when BACKUP_ENABLED is on.
 * Bull repeatable jobs, so with several servers each still runs once; a
 * failure is logged as an error (and reported to Sentry when monitoring is on)
 * and the restore check's result shows in /health.
 */

export const backupQueue = new Queue('db-backup', { redis: redisOptions() });
const watch = monitorQueue(backupQueue);

workOn(backupQueue).process(watch(async (job) => (job.data?.kind === 'verify' ? verifyLatestBackup(backupQueue.client) : backupDatabase())));
backupQueue.on('failed', (_job, err) => logger.error('Database backup failed', err));

export async function startDailyBackup(): Promise<void> {
  if (!env.BACKUP_ENABLED) return;
  await backupQueue.add({}, { repeat: { cron: '0 3 * * *', tz: 'UTC' }, jobId: 'daily-db-backup', attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 10 });
  await backupQueue.add({ kind: 'verify' }, { repeat: { cron: '30 4 * * 0', tz: 'UTC' }, jobId: 'weekly-backup-check', attempts: 1, removeOnComplete: 10 });
  logger.info('Daily database backup (03:00 UTC) and weekly restore check (Sun 04:30 UTC) scheduled');
}
