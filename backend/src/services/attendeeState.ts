import mongoose from 'mongoose';
import Session from '../models/Session';
import { StreamRun } from '../models/Usage';
import { readRehearsal, type Rehearsal } from '../utils/rehearsal';
import { activeSpotlight, readHands, spotlightCandidates, visibleHands, type HandEntry } from '../utils/attendeeControls';
import { consentedAmong } from './recordingConsent';
import { endTalksOf } from './talkStore';

/**
 * Where the rehearsal, the raised-hand queue, the spotlight and the presenters
 * are kept (on the Session, so a reload or a late joiner gets them with the
 * stage state). The rules themselves are pure: utils/rehearsal.ts and
 * utils/attendeeControls.ts.
 */

export interface AttendeeView {
  rehearsal: Rehearsal;
  /** Raised hands, first up first. */
  hands: HandEntry[];
  /** The person the stream shows alone, while they are on stage. */
  spotlight: string | null;
  /** Guests allowed to share a screen even while guests in general may not. */
  presenters: string[];
}

interface StoredControls {
  rehearsal?: unknown;
  hands?: unknown;
  spotlight?: unknown;
  presenters?: unknown[];
  crew?: Array<{ userId: unknown }>;
  kind?: unknown;
}

/** The fields readStageState selects for this view. */
export const ATTENDEE_FIELDS = 'rehearsal hands spotlight presenters kind';

export function attendeeViewOf(s: StoredControls, hostId: string, stage: string[]): AttendeeView {
  const crew = new Set([hostId, ...(s.crew ?? []).map((c) => String(c.userId))]);
  return {
    rehearsal: readRehearsal(s.rehearsal),
    hands: visibleHands(readHands(s.hands), crew),
    // A meeting has no stage: anyone seated may hold the spotlight.
    spotlight: activeSpotlight(s.spotlight ? String(s.spotlight) : null, spotlightCandidates({ meeting: s.kind === 'meeting', stage, hostId, crew: [...crew] })),
    presenters: (s.presenters ?? []).map(String).filter((id) => crew.has(id)),
  };
}

const oid = (id: string) => new mongoose.Types.ObjectId(id);

/** Is a real stream going out (a test stream is never counted)? Same source as the on-air pin. */
export async function isStreaming(sessionId: string): Promise<boolean> {
  return Boolean(await StreamRun.exists({ sessionId, endedAt: { $exists: false } }));
}

/** Raise keeps an existing place in the queue; lower removes it. */
export async function setHand(sessionId: string, userId: string, up: boolean): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return;
  if (!up) {
    await Session.updateOne({ _id: sessionId }, { $pull: { hands: { userId: oid(userId) } } });
    return;
  }
  await Session.updateOne({ _id: sessionId, 'hands.userId': { $ne: oid(userId) } }, { $push: { hands: { userId: oid(userId), at: new Date() } } });
}

export async function writeRehearsal(sessionId: string, r: Rehearsal): Promise<void> {
  await Session.updateOne({ _id: sessionId }, r.on ? { $set: { rehearsal: { on: true, record: r.record, since: new Date(r.since) } } } : { $unset: { rehearsal: 1 } });
}

/** Going live ends a rehearsal; answers whether one was running. */
export async function endRehearsalFor(sessionId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return false;
  const res = await Session.updateOne({ _id: sessionId, 'rehearsal.on': true }, { $unset: { rehearsal: 1 } });
  return res.modifiedCount > 0;
}

const REMEMBERED_TAKES = 200;

export async function rememberRehearsalTake(sessionId: string, takeId: string): Promise<void> {
  await Session.updateOne({ _id: sessionId }, { $push: { rehearsalTakeIds: { $each: [takeId], $slice: -REMEMBERED_TAKES } } });
}

export async function isRehearsalTake(sessionId: string | undefined, takeId: string): Promise<boolean> {
  if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId)) return false;
  return Boolean(await Session.exists({ _id: sessionId, rehearsalTakeIds: takeId }));
}

export async function setSpotlight(sessionId: string, userId: string | null): Promise<void> {
  await Session.updateOne({ _id: sessionId }, { $set: { spotlight: userId ? oid(userId) : null } });
}

export async function setPresenterFlag(sessionId: string, userId: string, on: boolean): Promise<void> {
  await Session.updateOne({ _id: sessionId }, on ? { $addToSet: { presenters: oid(userId) } } : { $pull: { presenters: oid(userId) } });
}

/** Mute all: nobody muted may unmute on a personal go-ahead given earlier. */
export async function clearUnmuteAsks(sessionId: string, userIds: string[]): Promise<void> {
  if (!userIds.length) return;
  await Session.updateOne({ _id: sessionId }, { $pull: { mayUnmute: { $in: userIds.map(oid) } } });
}

/**
 * Bring a guest on stage from the hand queue: the same rule as stage:set (a
 * guest who has not agreed to be recorded is asked first and waits backstage),
 * and their hand comes down.
 */
export async function bringOnFromQueue(sessionId: string, userId: string): Promise<'on' | 'asked'> {
  const agreed = (await consentedAmong(sessionId, [userId])).has(userId);
  const change = agreed
    ? { $addToSet: { stage: oid(userId) }, $pull: { stageAsk: oid(userId), hands: { userId: oid(userId) } } }
    : { $addToSet: { stageAsk: oid(userId) }, $pull: { hands: { userId: oid(userId) } } };
  await Session.updateOne({ _id: sessionId }, change);
  if (agreed) await endTalksOf(sessionId, userId);
  return agreed ? 'on' : 'asked';
}
