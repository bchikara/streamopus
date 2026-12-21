import crypto from 'crypto';
import mongoose from 'mongoose';
import Session from '../models/Session';
import { Recording } from '../models/Project';
import { MAX_TAKE_STAMPS, type TakeStamp } from '../utils/recordSelection';

/**
 * Where a take's selection lives (rec-selective-mixminus; utils/recordSelection.ts), and how a session take is
 * bound (security review round 8). The server makes every session take's id (`newTakeId`, sent back in the
 * start-recording acknowledgement and the recording-started broadcast); at the take's start `stampTakeStart`
 * stamps the selection on the session and creates the take's Recording bound to that session. No browser names a
 * take id or a binding: complete and assembly only join a Recording that already exists for that session
 * (services/takeParts.ts ensureRecording) and read the stamp from it (`stampForSession`), never by searching
 * take ids across a show. A session take with no stamp fails closed: nothing of it is assembled.
 */

type Id = mongoose.Types.ObjectId;

/** A take id only the server makes: its time plus 72 random bits, so it is never guessed or reused. */
export const newTakeId = (): string => `take-${Date.now().toString(36)}-${crypto.randomBytes(9).toString('hex')}`;

/** The name a session take's Recording has from its start until its first part names it (services/takeParts.ts). */
export const TAKE_PLACEHOLDER_NAME = 'Recording in progress';

/** The session's owner and its stamp of this take (stamp null when that session never stamped it); null when there is no such session. */
export async function stampForSession(sessionId: unknown, takeId: unknown): Promise<{ ownerId: string; stamp: TakeStamp | null } | null> {
  if (!mongoose.Types.ObjectId.isValid(String(sessionId))) return null;
  const s = await Session.findById(String(sessionId)).select('userId recordingTakes').lean<{ _id: Id; userId: Id; recordingTakes?: TakeStamp[] }>();
  if (!s) return null;
  const stamp = typeof takeId === 'string' ? s.recordingTakes?.find((t) => t.takeId === takeId) ?? null : null;
  return { ownerId: String(s.userId), stamp };
}

export interface TakeStart {
  sessionId: string;
  projectId: unknown;
  /** From newTakeId: never from a browser. */
  takeId: string;
  startedAt: Date;
  music?: { out: boolean; computerSound: boolean } | null;
}

/**
 * A session take's start. The selection is stamped atomically (one pipeline update reading it as it is now, so a
 * `record:select` racing the start lands in the stamp or as a change after it), then the take's Recording is
 * created bound to this session (both before anyone is told). Returns false when the take cannot be bound (no show); nothing is recorded then.
 */
export async function stampTakeStart(t: TakeStart): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(String(t.projectId))) return false;
  const skip = { $ifNull: ['$recordSkip', []] };
  const entry = { takeId: { $literal: t.takeId }, skip };
  // The stamp and the Recording are independent writes: at once, so Record waits for one round trip, not two.
  await Promise.all([
    Session.updateOne({ _id: t.sessionId }, [{
      $set: {
        recordingSkip: entry,
        recordingTakes: { $slice: [{ $concatArrays: [{ $ifNull: ['$recordingTakes', []] }, [entry]] }, -MAX_TAKE_STAMPS] },
      },
    }]),
    Recording.create({
      projectId: t.projectId, sessionId: t.sessionId, tempRecordingId: t.takeId, name: TAKE_PLACEHOLDER_NAME,
      duration: 0, status: 'processing', trackIds: [], tracks: [], participants: [], recordingStartedAt: t.startedAt,
      ...(t.music ? { music: t.music } : {}),
    }),
  ]);
  return true;
}
