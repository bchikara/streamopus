import mongoose from 'mongoose';
import Session from '../models/Session';
import { Recording } from '../models/Project';
import { MAX_TAKE_STAMPS, type TakeStamp } from '../utils/recordSelection';

/**
 * Where a take's selection lives (rec-selective-mixminus; utils/recordSelection.ts): on the session that ran the
 * take, read through the Recording's own `sessionId` (bound at its first assembly and never changed,
 * services/takeParts.ts ensureRecording), never by searching take ids across a show (security review round 7:
 * take ids come from the browser). A take id is used once per show (start-recording refuses a reused one).
 * Missing stamp on a session take = fail closed: only the session owner's media is kept.
 */

type Id = mongoose.Types.ObjectId;

/** The session's owner and its stamp of this take (stamp null when that session never stamped it); null when there is no such session. */
export async function stampForSession(sessionId: unknown, takeId: unknown): Promise<{ ownerId: string; stamp: TakeStamp | null } | null> {
  if (!mongoose.Types.ObjectId.isValid(String(sessionId))) return null;
  const s = await Session.findById(String(sessionId)).select('userId recordingTakes').lean<{ _id: Id; userId: Id; recordingTakes?: TakeStamp[] }>();
  if (!s) return null;
  const stamp = typeof takeId === 'string' ? s.recordingTakes?.find((t) => t.takeId === takeId) ?? null : null;
  return { ownerId: String(s.userId), stamp };
}

const okArgs = (projectId: unknown, takeId: unknown): takeId is string => typeof takeId === 'string' && takeId.length > 0 && mongoose.Types.ObjectId.isValid(String(projectId));

/** True when a session of this show stamped this take id (used to refuse, never to read a stamp). */
export async function takeStampedInShow(projectId: unknown, takeId: unknown): Promise<boolean> {
  if (!okArgs(projectId, takeId)) return false;
  return Boolean(await Session.exists({ projectId: String(projectId), 'recordingTakes.takeId': takeId }));
}

/** True when the show already has this take id: stamped by any of its sessions, or a take of it (a new take must not reuse it). */
export async function takeIdUsedInShow(projectId: unknown, takeId: unknown): Promise<boolean> {
  if (!okArgs(projectId, takeId)) return false;
  const [stamped, recorded] = await Promise.all([takeStampedInShow(projectId, takeId), Recording.exists({ projectId: String(projectId), tempRecordingId: takeId })]);
  return stamped || Boolean(recorded);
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
