import mongoose from 'mongoose';
import Session from '../../models/Session';
import { Recording } from '../../models/Project';
import { env } from '../../config/env';
import { planFor } from '../usage';
import { readStageState } from '../stageState';
import { takePausesOf } from '../takeControl';
import { ensureRecording } from '../takeParts';
import { addBackupCopyJob } from '../../queues/backupCopyQueue';
import { logger } from '../../utils/logger';
import { ensureBackupFor, startBackups, stopBackups, type BackupDeps, type BackupEntry } from './egress';
import { liveBackupDeps } from './ledger';
import type { StoredBackupPiece } from '../../types/backupCopy';
import { noBackupFor } from '../../utils/recordSelection';

/**
 * The studio's entry points for the backup copy (tracker rec-backup-cloud):
 * start with the take, start for someone who joins or comes on stage
 * mid-take, stop with every way a take ends. None of them throws or delays
 * the take: the backup is extra safety, never a reason a take fails.
 */

/** Whether this session's takes get a backup: on, storage set up, and the host's plan includes it. */
export async function backupAllowed(hostId: string): Promise<boolean> {
  if (!env.REC_BACKUP_ENABLED) return false;
  if (!env.R2_ENDPOINT || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY) return false;
  if (!env.USAGE_ENFORCE) return true;
  return (await planFor(hostId)).backupCopy;
}

/** A take started: a backup of everyone on stage who is in the room (`present`, when known). */
export async function startBackupCopies(sessionId: string, takeId: string, present?: Set<string>, deps: BackupDeps = liveBackupDeps): Promise<void> {
  try {
    const session = await Session.findById(sessionId).select('userId recordingSkip').lean<{ userId: mongoose.Types.ObjectId; recordingSkip?: { takeId?: string; skip?: unknown } }>();
    if (!session || !(await backupAllowed(String(session.userId)))) return;
    const stage = (await readStageState(sessionId))?.stage ?? [];
    // Someone whose camera or microphone the host left out gets no backup copy (it would record them).
    const leftOut = noBackupFor(session.recordingSkip, takeId);
    await startBackups(deps, sessionId, takeId, stage.filter((id) => mongoose.Types.ObjectId.isValid(id) && (!present || present.has(id)) && !leftOut.has(id)));
  } catch (error) {
    logger.warn('Backup copies did not start', { sessionId, error: (error as Error).message });
  }
}

/** Someone joined, came back or was brought on stage: a backup for them if a take is running and they are on stage. */
export async function ensureBackupCopy(sessionId: string, userId: string, deps: BackupDeps = liveBackupDeps): Promise<void> {
  try {
    if (!mongoose.Types.ObjectId.isValid(sessionId) || !mongoose.Types.ObjectId.isValid(userId)) return;
    const session = await Session.findById(sessionId).select('userId recordingActive activeRecordingId recordingSkip').lean<{ userId: mongoose.Types.ObjectId; recordingActive?: boolean; activeRecordingId?: string; recordingSkip?: { takeId?: string; skip?: unknown } }>();
    if (!session?.recordingActive || !session.activeRecordingId) return;
    if (noBackupFor(session.recordingSkip, session.activeRecordingId).has(userId)) return;
    const stage = (await readStageState(sessionId))?.stage ?? [];
    if (!stage.includes(userId) || !(await backupAllowed(String(session.userId)))) return;
    await ensureBackupFor(deps, sessionId, session.activeRecordingId, userId);
  } catch (error) {
    logger.warn('Backup copy did not start for a joiner', { sessionId, userId, error: (error as Error).message });
  }
}

function toPiece(e: BackupEntry): StoredBackupPiece {
  return { userId: e.userId, egressId: e.egressId as string, key: e.key as string, startMs: e.startedAt, status: 'recording' };
}

/**
 * The take ended (Stop, the host ending the session, the host dropping out):
 * stops every backup and stores them on the take's Recording, then queues
 * the job that collects the files. Never throws.
 */
export async function stopBackupCopies(sessionId: string, deps: BackupDeps = liveBackupDeps): Promise<void> {
  try {
    const entries = await stopBackups(deps, sessionId);
    if (!entries.length) return;
    const session = await Session.findById(sessionId).select('projectId userId name recordingStartTime recordingEndTime')
      .lean<{ projectId?: mongoose.Types.ObjectId; userId: mongoose.Types.ObjectId; name?: string; recordingStartTime?: Date; recordingEndTime?: Date }>();
    if (!session?.projectId) {
      logger.warn('Backup copies have no show to save into', { sessionId });
      return;
    }
    for (const takeId of Array.from(new Set(entries.map((e) => e.takeId)))) {
      const mine = entries.filter((e) => e.takeId === takeId);
      const cuts = await takePausesOf(sessionId, takeId);
      const takeStartMs = session.recordingStartTime?.getTime() ?? Math.min(...mine.map((e) => e.startedAt));
      const recording = await ensureRecording({
        recordingClientId: takeId, userId: String(session.userId), projectId: String(session.projectId), sessionId,
        name: session.name || 'Recording', streams: {}, startedAt: takeStartMs, ...(cuts.length ? { pauses: cuts } : {}),
      });
      await Recording.updateOne({ _id: recording._id }, {
        $set: { 'backupCopy.takeStartMs': takeStartMs, 'backupCopy.takeEndMs': session.recordingEndTime?.getTime() ?? deps.now(), 'backupCopy.cuts': cuts },
        $push: { 'backupCopy.pieces': { $each: mine.map(toPiece) } },
      });
      await addBackupCopyJob({ kind: 'finalize', recordingId: String(recording._id) });
      logger.info('Backup copies stopped', { sessionId, takeId, files: mine.length });
    }
  } catch (error) {
    logger.error('Backup copies did not stop cleanly', { sessionId, error: (error as Error).message });
  }
}
