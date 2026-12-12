import mongoose from 'mongoose';
import Session, { ISession } from '../models/Session';
import { liveCountdown, normalizePauses, takeCuts, type PauseSpan, type TakeCut } from '../utils/takePauses';

/**
 * The countdown before a take and the take's pauses, kept on the Session so
 * anyone joining or coming back sees the same state (rules in
 * utils/takePauses.ts). A finished take's pauses are kept as cuts on its
 * timeline until its Recording is assembled (controllers/takeController.ts).
 */

/** Keeps the list bounded, like audioOnlyTakeIds. */
const REMEMBERED_TAKES = 200;

const ms = (d: Date | undefined | null): number | null => (d ? d.getTime() : null);

/** Closed pauses of the running take (server ms). */
export function closedPauses(session: ISession): PauseSpan[] {
  return (session.recordingPauses ?? []).map((p) => ({ from: p.from.getTime(), to: p.to.getTime() }));
}

/** What the room needs to show a take's pause and countdown state; sent in every recording event. */
export function takeControlPayload(session: ISession, now = Date.now()) {
  return {
    paused: Boolean(session.recordingActive && session.recordingPausedAt),
    pausedAt: session.recordingActive ? ms(session.recordingPausedAt) : null,
    pauses: session.recordingActive ? closedPauses(session) : [],
    countdown: session.recordingActive ? null : liveCountdown(session.recordingCountdown, now),
    serverNow: now,
  };
}

/** A new take starts with no countdown and no pauses (the caller saves). */
export function resetTakeControl(session: ISession): void {
  session.recordingCountdown = undefined;
  session.recordingPausedAt = undefined;
  session.recordingPauses = undefined;
}

/** Ends the take's pause bookkeeping, closing an open pause at `now`; returns its cuts (the caller saves). */
export function finishTakePauses(session: ISession, now: number): TakeCut[] {
  const start = session.recordingStartTime?.getTime();
  const pauses = normalizePauses(closedPauses(session), ms(session.recordingPausedAt), now);
  resetTakeControl(session);
  return start ? takeCuts(start, pauses) : [];
}

/**
 * Marks the session's take as over (an open pause closes now) and keeps its
 * pauses for the Recording. Saves the session. Returns the ended take's id.
 */
export async function endTakeOnSession(session: ISession, now = Date.now()): Promise<string> {
  const takeId = session.activeRecordingId || '';
  const cuts = finishTakePauses(session, now);
  session.recordingActive = false;
  session.recordingEndTime = new Date(now);
  session.activeRecordingId = undefined;
  session.recordingQuality = undefined;
  // When the take ended, for the late-upload grace of utils/recordSelection.ts segmentRefusal.
  const stamp = (session.recordingTakes ?? []).find((t) => t.takeId === takeId);
  if (stamp && !stamp.endedAt) {
    stamp.endedAt = now;
    // Who took part, as the server saw it (on stage at the start or at the end): the anchor for their last segments.
    stamp.people = [...new Set([...(stamp.people ?? []), String(session.userId), ...(session.stage ?? []).map(String)])].slice(0, 200);
  }
  await session.save();
  if (takeId) await rememberTakePauses(String(session._id), takeId, cuts);
  return takeId;
}

export async function rememberTakePauses(sessionId: string, takeId: string, cuts: TakeCut[]): Promise<void> {
  if (!cuts.length) return;
  await Session.updateOne(
    { _id: sessionId },
    { $push: { takePauses: { $each: [{ takeId, cuts }], $slice: -REMEMBERED_TAKES } } },
  );
}

/** A finished take's pauses, for its Recording; empty when it was never paused. */
export async function takePausesOf(sessionId: string | undefined, takeId: string): Promise<TakeCut[]> {
  if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId)) return [];
  const session = await Session.findOne({ _id: sessionId, 'takePauses.takeId': takeId }).select('takePauses').lean<{ takePauses?: ISession['takePauses'] }>();
  const entry = session?.takePauses?.find((p) => p.takeId === takeId);
  return (entry?.cuts ?? []).map((c) => ({ atSec: c.atSec, durationSec: c.durationSec }));
}
