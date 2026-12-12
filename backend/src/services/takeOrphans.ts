import mongoose from 'mongoose';
import { MultipartUpload } from '../models/MultipartUpload';
import { Recording } from '../models/Project';
import { deleteObject } from './r2Service';
import { logger } from '../utils/logger';

/**
 * Take segments that were never assembled into a take (rec-selective-mixminus, security review 2026-12-11):
 * uploaded under a made-up take id, another session's take id, a stream nobody declared, or for a take whose
 * part never completed. Assembly only ever reads its own session's segments, so these are never shown; this
 * sweep deletes them from storage once they are ORPHAN_SEGMENT_DAYS old, so nothing left out lingers either.
 * A segment counts as assembled when its take's Recording (same take id, show and session) has a part for its
 * person (their own, or their phone's). Run from the retention sweep (services/retention.ts).
 * Checked by services/__checks__/take-orphans-db.check.ts.
 */

export const ORPHAN_SEGMENT_DAYS = 7;
const BATCH = 500;

type Id = mongoose.Types.ObjectId;
interface Row { _id: Id; key: string; userId: Id; projectId: Id; sessionId?: Id; recordingClientId: string; phoneCameraId?: Id }
interface RecLean { sessionId?: Id; takeParts?: Record<string, unknown> }

/** True when this segment's person has a part in its take's Recording of the same show and session. */
export function assembled(row: Pick<Row, 'userId' | 'sessionId' | 'phoneCameraId'>, rec: RecLean | null): boolean {
  if (!rec) return false;
  if (String(rec.sessionId ?? '') !== String(row.sessionId ?? '')) return false;
  const key = row.phoneCameraId ? `phone-${String(row.userId)}` : String(row.userId);
  return Boolean(rec.takeParts && key in rec.takeParts);
}

/** Deletes old take segments that never became part of a take; returns how many. */
export async function sweepOrphanSegments(now = Date.now()): Promise<number> {
  const before = new Date(now - ORPHAN_SEGMENT_DAYS * 24 * 3600_000);
  const rows = await MultipartUpload.find({
    recordingClientId: { $type: 'string' }, segmentIndex: { $exists: true }, status: 'completed', updatedAt: { $lt: before }, orphanCheckedAt: { $exists: false },
  }).select('key userId projectId sessionId recordingClientId phoneCameraId').limit(BATCH).lean<Row[]>();
  const recs = new Map<string, RecLean | null>();
  let removed = 0;
  for (const row of rows) {
    const k = `${row.projectId}:${row.recordingClientId}`;
    if (!recs.has(k)) recs.set(k, await Recording.findOne({ projectId: row.projectId, tempRecordingId: row.recordingClientId }).select('sessionId takeParts').lean<RecLean>());
    // Checked once: kept rows are marked so they never fill the next batch (security review round 7).
    if (assembled(row, recs.get(k) ?? null)) { await MultipartUpload.updateOne({ _id: row._id }, { $set: { orphanCheckedAt: new Date(now) } }); continue; }
    await deleteObject(row.key).catch((err: Error) => logger.warn('Orphan segment not deleted', { error: err.message }));
    await MultipartUpload.updateOne({ _id: row._id }, { $set: { status: 'aborted' } });
    removed++;
  }
  if (removed) logger.info('Orphan take segments deleted', { removed });
  return removed;
}
