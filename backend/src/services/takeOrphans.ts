import mongoose from 'mongoose';
import { MultipartUpload } from '../models/MultipartUpload';
import { Recording } from '../models/Project';
import { Track } from '../models/Track';
import Session from '../models/Session';
import { TAKE_PLACEHOLDER_NAME } from './takeSelection';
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

/** A take started by the server whose Recording got no part, no backup and no name this long after: nothing came. */
export const EMPTY_TAKE_DAYS = 2;
const NOTHING_CAME = { name: TAKE_PLACEHOLDER_NAME, backupCopy: { $exists: false }, $or: [{ takeParts: { $exists: false } }, { takeParts: {} }] };

/**
 * Removes Recordings a take's start made (services/takeSelection.ts stampTakeStart) that never received anything:
 * no part, no backup copy, still the start's name, and the session no longer running that take. They hold no
 * media, so deleting the row is all there is. Returns how many.
 */
export async function sweepEmptyTakes(now = Date.now()): Promise<number> {
  const before = new Date(now - EMPTY_TAKE_DAYS * 24 * 3600_000);
  const rows = await Recording.find({ ...NOTHING_CAME, sessionId: { $ne: null }, createdAt: { $lt: before } })
    .select('sessionId tempRecordingId').limit(BATCH).lean<Array<{ _id: Id; sessionId: Id; tempRecordingId?: string }>>();
  let removed = 0;
  for (const r of rows) {
    if (await Session.exists({ _id: r.sessionId, recordingActive: true, activeRecordingId: r.tempRecordingId })) continue;
    removed += (await Recording.deleteOne({ _id: r._id, ...NOTHING_CAME })).deletedCount;
  }
  if (removed) logger.info('Empty takes removed', { removed });
  return removed;
}

/** A renamed take (session name from the program recording, a backup or a declare) that still never got media: given this long. */
export const UNFINISHED_EMPTY_TAKE_DAYS = 7;
const NO_PARTS = { status: 'processing', duration: { $in: [0, null] }, backupCopy: { $exists: false }, $or: [{ takeParts: { $exists: false } }, { takeParts: {} }] };

/**
 * The 27 Nov case: a take still "processing", 0 sec, no part declared, no backup, whatever its name, a week after
 * its start. Kept when any upload of it got a part or finished, or it has a track: only takes that never received
 * any media go. A week, not the 24 h watch window, so a device that recorded offline still has time to send it.
 */
export async function sweepUnfinishedEmptyTakes(now = Date.now()): Promise<number> {
  const before = new Date(now - UNFINISHED_EMPTY_TAKE_DAYS * 24 * 3600_000);
  const rows = await Recording.find({ ...NO_PARTS, createdAt: { $lt: before } })
    .select('sessionId tempRecordingId').limit(BATCH).lean<Array<{ _id: Id; sessionId?: Id; tempRecordingId?: string }>>();
  let removed = 0;
  for (const r of rows) {
    if (r.sessionId && await Session.exists({ _id: r.sessionId, recordingActive: true, activeRecordingId: r.tempRecordingId })) continue;
    const media = await MultipartUpload.exists({
      $and: [
        { $or: [...(r.tempRecordingId ? [{ recordingClientId: r.tempRecordingId }] : []), { recordingId: r._id }] },
        { $or: [{ status: 'completed' }, { 'completedParts.0': { $exists: true } }] },
      ],
    });
    if (media || await Track.exists({ recordingId: r._id })) continue;
    removed += (await Recording.deleteOne({ _id: r._id, ...NO_PARTS })).deletedCount;
  }
  if (removed) logger.info('Unfinished empty takes removed', { removed });
  return removed;
}
