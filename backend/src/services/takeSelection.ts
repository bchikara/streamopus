import mongoose from 'mongoose';
import Session from '../models/Session';
import { MAX_TAKE_STAMPS, type TakeStamp } from '../utils/recordSelection';

/**
 * Where a take's selection lives (rec-selective-mixminus; utils/recordSelection.ts). A take is found by its id
 * across the whole show, never through the session an upload names (security review round 6): an upload under
 * another session, or none, can never pick a stamp, or the lack of one.
 */

type Id = mongoose.Types.ObjectId;

export interface StampedTake { sessionId: string; ownerId: string; stamp: TakeStamp }

/** The session of this show that stamped this take, with the stamp; null when none did. */
export async function takeStampOf(projectId: unknown, takeId: unknown): Promise<StampedTake | null> {
  if (typeof takeId !== 'string' || !takeId || !mongoose.Types.ObjectId.isValid(String(projectId))) return null;
  const s = await Session.findOne({ projectId: String(projectId), 'recordingTakes.takeId': takeId }).select('userId recordingTakes').lean<{ _id: Id; userId: Id; recordingTakes?: TakeStamp[] }>();
  const stamp = s?.recordingTakes?.find((t) => t.takeId === takeId);
  return s && stamp ? { sessionId: String(s._id), ownerId: String(s.userId), stamp } : null;
}

/**
 * Stamps a take's start atomically (one pipeline update reading the session's selection as it is at that
 * moment), so a `record:select` racing the start is either in the stamp or stamped as a change afterwards.
 */
export async function stampTakeStart(sessionId: string, takeId: string): Promise<void> {
  const skip = { $ifNull: ['$recordSkip', []] };
  const entry = { takeId: { $literal: takeId }, skip };
  await Session.updateOne({ _id: sessionId }, [{
    $set: {
      recordingSkip: entry,
      recordingTakes: { $slice: [{ $concatArrays: [{ $ifNull: ['$recordingTakes', []] }, [entry]] }, -MAX_TAKE_STAMPS] },
    },
  }]);
}
