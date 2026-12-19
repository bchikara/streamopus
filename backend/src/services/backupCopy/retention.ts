import mongoose from 'mongoose';
import { Recording } from '../../models/Project';
import { deleteObject } from '../r2Service';
import { logger } from '../../utils/logger';
import { expiredKeys } from './plan';
import type { RecordingBackupCopy } from '../../types/backupCopy';

/**
 * Backup copies are deleted once they are not needed (docs/legal/DATA_RETENTION.md):
 * a person's backup files get a `deleteAfter` when their own recording fully
 * arrived and was assembled without the backup (services/backupCopy/apply.ts),
 * REC_BACKUP_KEEP_DAYS later. A backup that was used stays with its recording
 * and goes when the recording is deleted (services/recordingPurge.ts).
 * Run by the retention sweep (services/retention.ts).
 */

const BATCH = 100;

export async function sweepBackupCopies(now = Date.now()): Promise<number> {
  const rows = await Recording.find({ 'backupCopy.pieces': { $elemMatch: { deleteAfter: { $lte: new Date(now) }, deleted: { $ne: true } } } })
    .select('_id backupCopy').limit(BATCH).lean<Array<{ _id: mongoose.Types.ObjectId; backupCopy?: RecordingBackupCopy }>>();
  let deleted = 0;
  for (const r of rows) {
    for (const key of expiredKeys(r.backupCopy, now)) {
      if (!(await deleteObject(key).catch(() => false))) {
        logger.warn('Backup copy file could not be deleted; will try again', { recordingId: String(r._id), key });
        continue;
      }
      await Recording.updateOne({ _id: r._id, 'backupCopy.pieces.key': key }, { $set: { 'backupCopy.pieces.$.deleted': true } });
      deleted++;
    }
  }
  if (deleted) logger.info('Retention: backup copies deleted', { deleted });
  return deleted;
}
