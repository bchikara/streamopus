import mongoose from 'mongoose';
import Session from '../models/Session';

/**
 * Audio-only (podcast) mode. One switch per session, set by the host or a
 * producer, the way Riverside ("Recording type") and Zencastr ("Record audio,
 * show video") do it: everyone can still turn a camera on to see each other,
 * but a take saves only each person's mic.
 *
 * The mode is fixed for a take when it starts. The take's id is remembered on
 * the session, so uploads that finish long after Stop (or after the switch was
 * flipped back) are still held to "no picture": the server drops the video of
 * anything a client sends for such a take.
 */

/** Keeps the list bounded; a session rarely has more than a handful of takes still uploading. */
const REMEMBERED_TAKES = 200;

export async function rememberAudioOnlyTake(sessionId: string, takeId: string): Promise<void> {
  await Session.updateOne(
    { _id: sessionId },
    { $push: { audioOnlyTakeIds: { $each: [takeId], $slice: -REMEMBERED_TAKES } } },
  );
}

export async function isAudioOnlyTake(sessionId: string | undefined, takeId: string): Promise<boolean> {
  if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId)) return false;
  return Boolean(await Session.exists({ _id: sessionId, audioOnlyTakeIds: takeId }));
}
