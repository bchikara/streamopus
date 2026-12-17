import mongoose from 'mongoose';
import type { Server } from 'socket.io';
import Session, { type ISession } from '../models/Session';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { roleInSession } from './sessionAccess';
import { crewRoomOf, forgetRoleEverywhere } from './crewRoom';
import { getIOSafe } from './socketService';
import {
  MAX_WAITING, clientLimits, knockStatus, knocking, meetingRoomOf, pickAdmitted, readWaiting,
  type KnockStatus, type MeetingRoomSettings, type WaitingEntry,
} from '../utils/meetingRoom';

/**
 * The meeting's lock and waiting room (rules in utils/meetingRoom.ts).
 *
 * Someone waiting holds no seat: they are not on the crew, so the studio page,
 * the LiveKit token and the studio socket refuse them exactly as they refuse a
 * stranger. Admitting is the only way from the list onto the crew, and only
 * the host or a producer can do it (controllers/meetingRoomController.ts).
 *
 * Pushes: the room's state (`meeting-room`) to everyone in the studio; the
 * waiting list (`meeting-lobby`) to the crew room only (names of people not
 * yet admitted are not for the other guests); the decision
 * (`meeting-lobby-decision`) to the knocker's own user room. The knocker's
 * page also asks over REST, so a lost push only delays them.
 */

export interface MeetingRoomState extends MeetingRoomSettings {
  sessionId: string;
  /** The meeting is being recorded (active speaker + shared screen, services/meetingRecording.ts). */
  recording: boolean;
  pageSize: number;
  topSpeakers: number;
}

const oid = (id: string) => new mongoose.Types.ObjectId(id);

export function roomStateOf(session: Pick<ISession, '_id' | 'meetingRoom' | 'programRecording'>): MeetingRoomState {
  return {
    sessionId: String(session._id),
    ...meetingRoomOf(session.meetingRoom),
    recording: Boolean(session.programRecording?.egressId),
    ...clientLimits({ pageSize: env.MEETING_PAGE_SIZE, topSpeakers: env.MEETING_TOP_SPEAKERS }),
  };
}

/** The waiting list as the host's panel shows it: names and when they knocked, never anything else. */
export function lobbyView(session: Pick<ISession, 'waiting'>): Array<{ userId: string; name: string; at: number }> {
  return knocking(readWaiting(session.waiting)).map(({ userId, name, at }) => ({ userId, name, at }));
}

async function readSession(sessionId: string) {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return null;
  return Session.findById(sessionId).select('userId kind crew removed meetingRoom waiting programRecording status');
}

/** Tell the studio about the room and the crew about who is waiting. Never throws. */
export async function pushMeetingRoom(sessionId: string, io: Server | null = getIOSafe()): Promise<void> {
  try {
    const s = io ? await readSession(sessionId) : null;
    if (!io || !s) return;
    io.to(`studio:${sessionId}`).emit('meeting-room', roomStateOf(s));
    io.to(crewRoomOf(sessionId)).emit('meeting-lobby', { sessionId, waiting: lobbyView(s) });
  } catch (error) {
    logger.warn('Meeting room push failed', { sessionId, error: (error as Error).message });
  }
}

/**
 * Put this person in the waiting room. Knocking again keeps their place; a
 * denied person stays denied. 'full' when the list is at its cap.
 */
export async function knock(sessionId: string, who: { userId: string; name: string; role: 'producer' | 'guest' }): Promise<KnockStatus | 'full'> {
  const s = await readSession(sessionId);
  if (!s) return 'none';
  const entry = readWaiting(s.waiting).find((w) => w.userId === who.userId);
  if (entry) return entry.denied ? 'denied' : 'waiting';
  const res = await Session.updateOne(
    { _id: s._id, 'waiting.userId': { $ne: oid(who.userId) }, [`waiting.${MAX_WAITING - 1}`]: { $exists: false } },
    { $push: { waiting: { userId: oid(who.userId), name: who.name.slice(0, 60), at: new Date(), role: who.role } } },
  );
  if (res.modifiedCount === 0) {
    const again = await readSession(sessionId);
    const now = again ? readWaiting(again.waiting).find((w) => w.userId === who.userId) : undefined;
    if (!now) return 'full';
  }
  logger.info('Meeting knock', { sessionId, userId: who.userId });
  void pushMeetingRoom(sessionId);
  return 'waiting';
}

/** What the knocker's page is told. */
export async function statusOf(sessionId: string, userId: string): Promise<KnockStatus> {
  const s = await readSession(sessionId);
  if (!s) return 'none';
  return knockStatus({
    seated: roleInSession(s, userId) !== null,
    removed: (s.removed ?? []).some((r) => String(r) === userId),
    entry: readWaiting(s.waiting).find((w) => w.userId === userId),
  });
}

/** Seat these people from the waiting list (as the role they knocked with) and tell each one. Returns who got in. */
export async function admit(sessionId: string, ask: { all?: unknown; userIds?: unknown }): Promise<string[]> {
  const s = await readSession(sessionId);
  if (!s) return [];
  const removed = new Set((s.removed ?? []).map(String));
  const picked = pickAdmitted(readWaiting(s.waiting), ask).filter((w) => !removed.has(w.userId));
  const seated: string[] = [];
  for (const w of picked) {
    // Pulled first and seated only if this call took them off the list, so two admits never seat twice.
    const took = await Session.updateOne({ _id: s._id, 'waiting.userId': oid(w.userId) }, { $pull: { waiting: { userId: oid(w.userId) } } });
    if (took.modifiedCount === 0) continue;
    await seat(s._id, w);
    seated.push(w.userId);
  }
  const io = getIOSafe();
  for (const id of seated) {
    if (io) {
      forgetRoleEverywhere(io, sessionId, id);
      io.to(`user:${id}`).emit('meeting-lobby-decision', { sessionId, admitted: true });
    }
  }
  if (seated.length) logger.info('Meeting admitted', { sessionId, count: seated.length });
  await pushMeetingRoom(sessionId, io);
  return seated;
}

async function seat(sessionId: unknown, w: WaitingEntry): Promise<void> {
  await Session.updateOne(
    { _id: sessionId, 'crew.userId': { $ne: oid(w.userId) } },
    { $push: { crew: { userId: oid(w.userId), name: w.name, role: w.role, joinedAt: new Date() } } },
  );
}

/** Turn this knock away. They are told, and cannot knock again in this meeting. */
export async function deny(sessionId: string, userId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return false;
  const res = await Session.updateOne({ _id: sessionId, waiting: { $elemMatch: { userId: oid(userId), denied: { $ne: true } } } }, { $set: { 'waiting.$.denied': true } });
  if (res.modifiedCount === 0) return false;
  getIOSafe()?.to(`user:${userId}`).emit('meeting-lobby-decision', { sessionId, admitted: false });
  logger.info('Meeting knock denied', { sessionId, userId });
  await pushMeetingRoom(sessionId);
  return true;
}

/** Change the lock or the waiting room. Turning the waiting room off lets everyone still waiting in. */
export async function setMeetingRoom(sessionId: string, patch: Partial<MeetingRoomSettings>): Promise<MeetingRoomState | null> {
  const set: Record<string, boolean> = {};
  if (typeof patch.locked === 'boolean') set['meetingRoom.locked'] = patch.locked;
  if (typeof patch.waitingRoom === 'boolean') set['meetingRoom.waitingRoom'] = patch.waitingRoom;
  const s = await Session.findOneAndUpdate({ _id: sessionId, kind: 'meeting' }, { $set: set }, { new: true }).select('meetingRoom programRecording waiting');
  if (!s) return null;
  if (patch.waitingRoom === false && knocking(readWaiting(s.waiting)).length) await admit(sessionId, { all: true });
  else await pushMeetingRoom(sessionId);
  logger.info('Meeting room changed', { sessionId, ...patch });
  return roomStateOf(s);
}
