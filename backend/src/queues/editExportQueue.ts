import Queue from 'bull';
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';

import { env } from '../config/env';
import { Export } from '../models/Project';
import {
  endExport, EXPORT_TMP, isRunningHere, MAX_RENDERING_PER_USER, removeWorkDir, STALE_MS, type ExportRow,
} from '../services/export/exportStore';
import { killAllChildren } from '../services/export/ffmpegRun';
import { idleLongEnough } from '../services/export/workDirs';
import { noteShutdown, runExport } from '../services/export/runExport';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { runTick } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Renders the editor's exports (services/export). One job per export; the
 * Export row, not the job, holds the state the person sees.
 *
 * What happens when a worker dies mid-render: its export stays "rendering"
 * but stops writing its sign of life. The recovery pass below (at start and
 * every half minute) queues such an export again, and the new run continues
 * from the chunks already on disk. After a few such restarts it is marked
 * failed instead, so nothing renders for ever.
 */

export interface EditExportJob { exportId: string; userId: string }

const MAX_RECOVERIES = 3;
const RECOVERY_EVERY_MS = 30_000;
const DEFER_MS = 10_000;
const STOPPED = 'The export stopped unexpectedly. Try again.';

export const editExportQueue = new Queue<EditExportJob>('edit-export', {
  redis: redisOptions(),
  // Rendering happens in ffmpeg, outside this process, so the lock is always renewed in time; a lost lock means a dead worker.
  settings: { lockDuration: 60_000, stalledInterval: 30_000, maxStalledCount: 10 },
});
const watch = monitorQueue(editExportQueue);

export async function enqueueExport(exportId: string, userId: string, delay = 0): Promise<string> {
  const jobId = `${exportId}-${randomUUID().slice(0, 8)}`;
  await editExportQueue.add({ exportId, userId }, { jobId, delay, attempts: 1, removeOnComplete: 100, removeOnFail: 100 });
  await Export.updateOne({ _id: exportId }, { $set: { jobId } });
  return jobId;
}

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

workOn(editExportQueue).process(env.EXPORT_WORKER_CONCURRENCY, watch(async (job) => {
  const { exportId, userId } = job.data;
  const others = await Export.countDocuments({ userId, status: 'rendering', _id: { $ne: exportId }, heartbeatAt: { $gt: new Date(Date.now() - STALE_MS) } });
  if (others >= MAX_RENDERING_PER_USER) {
    await enqueueExport(exportId, userId, DEFER_MS);
    return { outcome: 'deferred' };
  }
  let outcome = await runExport(exportId);
  if (outcome === 'skipped' && !isRunningHere(exportId) && (await Export.exists({ _id: exportId, status: 'rendering' }))) {
    // Picked up right after its worker died: wait until that worker's last sign of life is old enough to take over.
    await wait(STALE_MS + 2000);
    outcome = await runExport(exportId);
  }
  logger.info('Export job finished', { jobId: job.id, exportId, outcome });
  return { outcome };
}));

editExportQueue.on('failed', (job, err) => {
  logger.error('Export job failed', { jobId: job?.id, exportId: job?.data?.exportId, error: err.message });
});

async function jobAlive(jobId: string | undefined): Promise<boolean> {
  if (!jobId) return false;
  const job = await editExportQueue.getJob(jobId);
  if (!job) return false;
  const state = await job.getState();
  return state === 'waiting' || state === 'delayed' || state === 'active';
}

async function recoverOne(row: ExportRow): Promise<void> {
  const exportId = String(row._id);
  if (isRunningHere(exportId)) return;
  if ((row.recoveries ?? 0) >= MAX_RECOVERIES) {
    await endExport(exportId, 'error', { error: STOPPED });
    removeWorkDir(exportId);
    logger.error('Export gave up after repeated restarts', { exportId });
    return;
  }
  await Export.updateOne({ _id: exportId }, { $inc: { recoveries: 1 } });
  await enqueueExport(exportId, String(row.userId));
  logger.warn('Export queued again after its worker stopped', { exportId, recoveries: (row.recoveries ?? 0) + 1 });
}

/** Finds exports whose worker is gone (or whose job was lost) and queues them again. */
export async function recoverStaleExports(): Promise<number> {
  const quiet = new Date(Date.now() - STALE_MS * 2);
  const rows = await Export.find({
    $or: [{ status: 'rendering', heartbeatAt: { $lt: quiet } }, { status: 'queued', createdAt: { $lt: quiet } }],
  }).select('-doc').lean<ExportRow[]>();
  let recovered = 0;
  for (const row of rows) {
    if (await jobAlive(row.jobId)) continue;
    await recoverOne(row);
    recovered++;
  }
  return recovered;
}

/**
 * Removes work folders that belong to no export still in progress (left by a crash after the row had ended)
 * and that nobody has written to for an hour: another Cue process on this machine may be rendering in one.
 */
async function sweepWorkDirs(): Promise<void> {
  if (!fs.existsSync(EXPORT_TMP)) return;
  const names = fs.readdirSync(EXPORT_TMP).filter((n) => /^[0-9a-f]{24}$/.test(n));
  if (names.length === 0) return;
  const live = await Export.find({ _id: { $in: names }, status: { $in: ['queued', 'rendering'] } }).select('_id').lean<Array<{ _id: unknown }>>();
  const keep = new Set(live.map((r) => String(r._id)));
  for (const name of names) if (!keep.has(name) && !isRunningHere(name) && idleLongEnough(path.join(EXPORT_TMP, name))) removeWorkDir(name);
}

let recovery: NodeJS.Timeout | null = null;
/** Starts the recovery pass. Call once the database is connected. */
export function startExportRecovery(): void {
  if (recovery) return;
  const pass = () => void runTick('export-recovery', () => recoverStaleExports().then(sweepWorkDirs));
  pass();
  recovery = setInterval(pass, RECOVERY_EVERY_MS);
  recovery.unref();
}

// A stopping process takes its ffmpeg children with it; the exports stay "rendering" and are continued by the next worker.
for (const signal of ['SIGTERM', 'SIGINT', 'SIGUSR2'] as const) {
  process.once(signal, () => {
    noteShutdown();
    killAllChildren();
    process.kill(process.pid, signal);
  });
}
