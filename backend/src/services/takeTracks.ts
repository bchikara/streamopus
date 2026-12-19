import mongoose from 'mongoose';
import { Recording } from '../models/Project';
import { Track } from '../models/Track';
import { deleteObject } from './r2Service';
import { OPEN_TAKE, TakeLocked } from './takeParts';

/**
 * Every write that puts new media on a take goes through here (security review 2026-12-18): take assembly
 * (queues/takeAssemblyQueue.ts) and the backup fill (services/backupCopy/fallback.ts). The new tracks are made as
 * their own documents first; they replace the stream's old ones in ONE write conditional on the take still being
 * open (takeParts.ts OPEN_TAKE). A take approved or trashed meanwhile matches nothing: the new tracks are removed,
 * TakeLocked is thrown, and the old media stays exactly as it was. Only after the swap are the old tracks deleted.
 */
export async function swapTracks(recordingId: unknown, old: Array<{ _id: mongoose.Types.ObjectId; s3Key?: string }>, added: mongoose.Types.ObjectId[]): Promise<void> {
  const oldIds = old.map((t) => t._id);
  const done = await Recording.updateOne({ _id: recordingId, ...OPEN_TAKE }, [
    { $set: { trackIds: { $setUnion: [{ $setDifference: [{ $ifNull: ['$trackIds', []] }, oldIds] }, added] } } },
  ]);
  if (done.matchedCount !== 1) {
    await Track.deleteMany({ _id: { $in: added } });
    throw new TakeLocked('approved');
  }
  if (!old.length) return;
  await Track.deleteMany({ _id: { $in: oldIds } });
  await Promise.all(old.map((t) => (t.s3Key?.startsWith('uploads/') ? deleteObject(t.s3Key).catch(() => false) : false)));
}
