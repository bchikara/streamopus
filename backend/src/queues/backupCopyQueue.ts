import Queue from 'bull';

import { Recording } from '../models/Project';
import { egressClient } from '../services/livekitServer';
import { egressRunning } from '../services/backupCopy/egress';
import { repairPerson, settlePerson } from '../services/backupCopy/fallback';
import { readTakePart } from '../services/takeParts';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import type { RecordingBackupCopy, StoredBackupPiece } from '../types/backupCopy';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * The server's backup copy of each person after a take (services/backupCopy/):
 *
 *   finalize  waits until LiveKit has finished writing every backup file, stores
 *             each one's length and real start, then fills holes for people
 *             already assembled, and queues `settle`.
 *   settle    REC_BACKUP_WAIT_MIN later: anyone whose own recording never
 *             arrived (closed tab, crash) gets the backup as their recording.
 *             Someone still assembling is looked at again later.
 */

export interface BackupCopyJob { kind: 'finalize' | 'settle'; recordingId: string; round?: number }

const FINALIZE_ATTEMPTS = 120;
const RETRY_MS = 10_000;
/** A person still assembling is looked at again this many times, REC_BACKUP_WAIT_MIN apart. */
const SETTLE_ROUNDS = 6;

export const backupCopyQueue = new Queue<BackupCopyJob>('backup-copy', {
  redis: redisOptions(),
});
const watch = monitorQueue(backupCopyQueue);

export async function addBackupCopyJob(data: BackupCopyJob, delayMs = 0): Promise<void> {
  await backupCopyQueue.add(data, {
    jobId: `backup-${data.kind}-${data.recordingId}-${data.round ?? 0}`,
    delay: delayMs,
    attempts: data.kind === 'finalize' ? FINALIZE_ATTEMPTS : 3,
    backoff: { type: 'fixed', delay: RETRY_MS },
    removeOnComplete: 100,
    removeOnFail: 200,
  });
}

class StillWriting extends Error {}

/** One backup file's outcome from LiveKit; throws while it is still being written. */
async function finalizePiece(recordingId: string, piece: StoredBackupPiece): Promise<void> {
  const [info] = await (await egressClient()).listEgress({ egressId: piece.egressId });
  if (info && egressRunning(info.status)) throw new StillWriting('A backup file is still being written');
  const file = info?.fileResults?.[0];
  const ok = Boolean(file && file.size > BigInt(0) && file.duration > BigInt(0));
  const set: Record<string, unknown> = { 'backupCopy.pieces.$.status': ok ? 'saved' : 'failed' };
  if (ok && file) {
    set['backupCopy.pieces.$.durationSec'] = Number(file.duration) / 1e9;
    set['backupCopy.pieces.$.size'] = Number(file.size);
    // LiveKit's own start time (when the file's first frame was written) places the file on the take better than our request time.
    const startNs = Number(file.startedAt || info?.startedAt || 0);
    if (startNs > 0) set['backupCopy.pieces.$.startMs'] = Math.round(startNs / 1e6);
  } else {
    set['backupCopy.pieces.$.error'] = info?.error || 'The backup file was not written';
    logger.warn('Backup copy file missing', { recordingId, egressId: piece.egressId, error: info?.error });
  }
  await Recording.updateOne({ _id: recordingId, 'backupCopy.pieces.egressId': piece.egressId }, { $set: set });
}

async function readCopy(recordingId: string): Promise<RecordingBackupCopy | null> {
  const doc = await Recording.findById(recordingId).select('backupCopy').lean<{ backupCopy?: RecordingBackupCopy }>();
  return doc?.backupCopy ?? null;
}

const peopleOf = (copy: RecordingBackupCopy): string[] => Array.from(new Set(copy.pieces.map((p) => p.userId)));

async function finalize(data: BackupCopyJob): Promise<void> {
  const copy = await readCopy(data.recordingId);
  if (!copy) return;
  for (const piece of copy.pieces.filter((p) => p.status === 'recording')) await finalizePiece(data.recordingId, piece);
  for (const userId of peopleOf(copy)) {
    const part = await readTakePart(data.recordingId, userId);
    if (part?.status !== 'ready') continue;
    await repairPerson(data.recordingId, userId).catch((e: Error) => logger.warn('Backup copy repair failed', { recordingId: data.recordingId, userId, error: e.message }));
  }
  await addBackupCopyJob({ kind: 'settle', recordingId: data.recordingId, round: 1 }, env.REC_BACKUP_WAIT_MIN * 60_000);
}

async function settle(data: BackupCopyJob): Promise<void> {
  const copy = await readCopy(data.recordingId);
  if (!copy) return;
  let waiting = 0;
  for (const userId of peopleOf(copy)) {
    try {
      if ((await settlePerson(data.recordingId, userId)) === 'waiting') waiting++;
    } catch (error) {
      logger.error('Backup copy could not be used', { recordingId: data.recordingId, userId, error: (error as Error).message });
    }
  }
  const round = data.round ?? 1;
  if (waiting && round < SETTLE_ROUNDS) await addBackupCopyJob({ kind: 'settle', recordingId: data.recordingId, round: round + 1 }, Math.max(1, env.REC_BACKUP_WAIT_MIN) * 60_000);
}

workOn(backupCopyQueue).process(watch(async (job) => {
  if (job.data.kind === 'finalize') await finalize(job.data);
  else await settle(job.data);
}));

backupCopyQueue.on('failed', (job, error) => {
  if (error instanceof StillWriting && job.attemptsMade < (job.opts.attempts ?? 1)) return;
  // Gave up waiting for a file: settle with what was saved, so a missing person still gets what there is.
  if (job.data.kind === 'finalize') void addBackupCopyJob({ kind: 'settle', recordingId: job.data.recordingId, round: 1 }, env.REC_BACKUP_WAIT_MIN * 60_000).catch(() => undefined);
  logger.warn('Backup copy job failed', { kind: job.data.kind, recordingId: job.data.recordingId, attempt: job.attemptsMade, error: error.message });
});
