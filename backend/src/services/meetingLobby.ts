import { createHash } from 'crypto';
import mongoose from 'mongoose';
import type { Server } from 'socket.io';
import Session, { type ISession } from '../models/Session';
import User from '../models/User';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { roleInSession } from './sessionAccess';
import { crewRoomOf, forgetRoleEverywhere } from './crewRoom';
import { getIOSafe } from './socketService';
import { producerSeatFree } from './roleChange';
import { isInvitedProducer } from '../utils/producerSeat';
import { admitRoom } from '../utils/billing/meetingPlan';
import { meetingCapOf, presentIn, tellCrewFull, tellCrewUnchecked } from './billing/meetingSeats';
import {
  MAX_WAITING, admitRole, askCoolingOff, clientLimits, knockStatus, meetingRoomOf, pickAdmitted, readWaiting,
  type KnockStatus, type MeetingRoomSettings, type WaitingEntry,
} from '../utils/meetingRoom';

/**
 * The meeting's lock and waiting room (rules in utils/meetingRoom.ts).
 *
 * Someone waiting holds no seat: they are not on the crew, so the studio page,
 * the LiveKit token and the studio socket refuse them exactly as they refuse a
 * stranger. Admitting is the only way from the list onto the crew, and only
 * the host or a producer can do it (controllers/meetingRoomController.ts). A
 * producer seat asked for while knocking is checked again at admit time
 * (`roleAtAdmit`): the same producer link (by hash) or a standing invite, and
 * a free producer seat on the plan; otherwise they come in as a guest.
 *
 * Denied people move from `waiting` to `lobbyDenied`, so they never count
 * against the list's cap; Deny all clears the whole list the same way.
 *
 * Pushes: the room's state (`meeting-room`) to everyone in the studio; the
 * waiting list (`meeting-lobby`) to the crew room only (names of people not
 * yet admitted are not for the other guests); the decision
 * (`meeting-lobby-decision`) to the knocker's own user room. The knocker's
 * page also asks over REST, so a lost push only delays them.
 *
 * Studios use the same list (studio-ask-to-join): link knocks when their
 * waiting room is on, and ask-knocks from the studio address
 * (services/askToJoin.ts). A session that ended or was cancelled has nobody
 * waiting: its list reads empty and nobody can knock.
 */

export interface MeetingRoomState extends MeetingRoomSettings {
  sessionId: string;
  /** The meeting is being recorded (active speaker + shared screen, services/meetingRecording.ts). */
  recording: boolean;
  pageSize: number;
  topSpeakers: number;
}

const oid = (id: string) => new mongoose.Types.ObjectId(id);

/** What a knock keeps of the producer link it came through: a hash, never the token. */
export const linkHashOf = (token: string): string => createHash('sha256').update(token).digest('hex');

const deniedSet = (s: Pick<ISession, 'lobbyDenied'>): Set<string> => new Set((s.lobbyDenied ?? []).map(String));
const over = (s: { status?: string }): boolean => s.status === 'ended' || s.status === 'cancelled';
type ListOf = Pick<ISession, 'waiting' | 'lobbyDenied'> & { status?: string };
const waitingOf = (s: ListOf): WaitingEntry[] => (over(s) ? [] : readWaiting(s.waiting, deniedSet(s)));
/** Turned away for good (a link knock), or lately after asking (ASK_COOLDOWN_MS). */
const isDenied = (s: Pick<ISession, 'lobbyDenied' | 'askDenied'>, userId: string): boolean => deniedSet(s).has(userId) || askCoolingOff(s.askDenied, userId);

export function roomStateOf(session: Pick<ISession, '_id' | 'meetingRoom' | 'programRecording'>): MeetingRoomState {
  return {
    sessionId: String(session._id),
    ...meetingRoomOf(session.meetingRoom),
    recording: Boolean(session.programRecording?.egressId),
    ...clientLimits({ pageSize: env.MEETING_PAGE_SIZE, topSpeakers: env.MEETING_TOP_SPEAKERS }),
  };
}

/** The waiting list as the host's panel shows it: names, when they knocked, and the seat they would take. */
export function lobbyView(session: ListOf): Array<{ userId: string; name: string; at: number; role: 'producer' | 'guest'; asked?: true }> {
  return waitingOf(session).map(({ userId, name, at, role, source }) => ({ userId, name, at, role, ...(source === 'ask' ? { asked: true as const } : {}) }));
}

async function readSession(sessionId: string) {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return null;
  return Session.findById(sessionId).select('userId kind crew removed meetingRoom waiting lobbyDenied askDenied programRecording status producerToken invitees');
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

export interface Knock { userId: string; name: string; role: 'producer' | 'guest'; via?: 'link' | 'invite'; linkToken?: string; source?: 'ask' }

/**
 * Put this person in the waiting room. Knocking again keeps their place; a
 * denied person stays denied. 'full' when MAX_WAITING people are waiting;
 * 'none' when the session is gone or over.
 */
export async function knock(sessionId: string, who: Knock): Promise<KnockStatus | 'full'> {
  const s = await readSession(sessionId);
  if (!s || over(s)) return 'none';
  if (isDenied(s, who.userId)) return 'denied';
  if (waitingOf(s).some((w) => w.userId === who.userId)) return 'waiting';
  // A lapsed ask-knock still sits in the stored list: take it out so the new knock goes to the back.
  if ((s.waiting ?? []).some((w) => String(w.userId) === who.userId)) await Session.updateOne({ _id: s._id }, { $pull: { waiting: { userId: oid(who.userId) } } });
  const producer = who.role === 'producer' && (who.via === 'invite' || (who.via === 'link' && Boolean(who.linkToken)));
  const entry = {
    userId: oid(who.userId), name: who.name.slice(0, 60), at: new Date(), role: producer ? 'producer' : 'guest',
    ...(producer ? { via: who.via } : {}), ...(producer && who.via === 'link' && who.linkToken ? { linkHash: linkHashOf(who.linkToken) } : {}),
    ...(who.source === 'ask' ? { source: 'ask' } : {}),
  };
  const res = await Session.updateOne(
    { _id: s._id, status: { $nin: ['ended', 'cancelled'] }, 'waiting.userId': { $ne: oid(who.userId) }, lobbyDenied: { $ne: oid(who.userId) }, [`waiting.${MAX_WAITING - 1}`]: { $exists: false } },
    { $push: { waiting: entry } },
  );
  if (res.modifiedCount === 0) {
    const again = await readSession(sessionId);
    if (!again || over(again)) return 'none';
    if (isDenied(again, who.userId)) return 'denied';
    if (!waitingOf(again).some((w) => w.userId === who.userId)) return 'full';
  }
  logger.info('Knock', { sessionId, userId: who.userId, role: entry.role, source: who.source ?? 'link' });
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
    denied: isDenied(s, userId),
    entry: waitingOf(s).find((w) => w.userId === userId),
  });
}

/** The knocker gives up (Cancel). True when they were waiting. */
export async function withdraw(sessionId: string, userId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return false;
  const res = await Session.updateOne({ _id: sessionId, 'waiting.userId': oid(userId) }, { $pull: { waiting: { userId: oid(userId) } } });
  if (res.modifiedCount === 0) return false;
  logger.info('Knock withdrawn', { sessionId, userId });
  await pushMeetingRoom(sessionId);
  return true;
}

/** The seat an admitted knocker takes, re-checked now (utils/meetingRoom.ts admitRole). */
async function roleAtAdmit(s: ISession, w: WaitingEntry): Promise<'producer' | 'guest'> {
  if (w.role !== 'producer') return 'guest';
  const fresh = await Session.findById(s._id).select('userId crew producerToken invitees');
  if (!fresh) return 'guest';
  const seatFree = (await producerSeatFree(fresh, w.userId)).ok;
  let stillInvited = false;
  if (w.via === 'invite') {
    const u = await User.findById(w.userId).select('email emailVerified provider').lean<{ email?: string; emailVerified?: boolean; provider?: string }>();
    stillInvited = Boolean(u) && isInvitedProducer({ email: u?.email, emailVerified: u?.emailVerified, provider: u?.provider, signedIn: true }, fresh.invitees);
  }
  return admitRole(w, { linkHash: fresh.producerToken ? linkHashOf(fresh.producerToken) : null, stillInvited, seatFree });
}

/**
 * The knocks that fit under the plan's size, first knock first. A knock for a
 * co-host seat is not counted against it (co-hosts always get in).
 */
async function withinMeetingSize(sessionId: string, wanted: WaitingEntry[]): Promise<WaitingEntry[]> {
  const { cap, plan } = await meetingCapOf(sessionId);
  if (cap === null || wanted.length === 0) return wanted;
  const guests = wanted.filter((w) => w.role !== 'producer');
  const present = await presentIn(sessionId);
  if (!present) {
    // Fail closed: LiveKit could not be read, so only co-hosts come in now; the rest keep waiting.
    tellCrewUnchecked(sessionId);
    return wanted.filter((w) => w.role === 'producer');
  }
  const room = admitRoom(present.size, cap, guests.length);
  if (room >= guests.length) return wanted;
  const keep = new Set(guests.slice(0, room).map((w) => w.userId));
  logger.info('Meeting full: admits held in the waiting room', { sessionId, cap, held: guests.length - room });
  tellCrewFull(sessionId, plan);
  return wanted.filter((w) => w.role === 'producer' || keep.has(w.userId));
}

/** Seat these people from the waiting list and tell each one. Returns who got in. */
export async function admit(sessionId: string, ask: { all?: unknown; userIds?: unknown }): Promise<string[]> {
  const s = await readSession(sessionId);
  if (!s) return [];
  const removed = new Set((s.removed ?? []).map(String));
  const wanted = pickAdmitted(waitingOf(s), ask).filter((w) => !removed.has(w.userId));
  // The plan's meeting size (services/billing/meetingSeats.ts), meetings only: the rest stay waiting and the crew is told why.
  const picked = s.kind === 'meeting' ? await withinMeetingSize(sessionId, wanted) : wanted;
  const seated: string[] = [];
  for (const w of picked) {
    // Pulled first and seated only if this call took them off the list, so two admits never seat twice.
    const took = await Session.updateOne({ _id: s._id, 'waiting.userId': oid(w.userId) }, { $pull: { waiting: { userId: oid(w.userId) } } });
    if (took.modifiedCount === 0) continue;
    const role = await roleAtAdmit(s, w);
    await Session.updateOne(
      { _id: s._id, 'crew.userId': { $ne: oid(w.userId) } },
      { $push: { crew: { userId: oid(w.userId), name: w.name, role, joinedAt: new Date() } } },
    );
    if (w.role === 'producer' && role !== 'producer') logger.info('Meeting knock seated as guest: producer seat no longer valid', { sessionId, userId: w.userId });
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

/** Turn these knocks away (all of them with `all`, the host's Clear lobby). They are told, and cannot knock again. */
export async function deny(sessionId: string, who: { all: true } | { userId: string }): Promise<number> {
  const s = await readSession(sessionId);
  if (!s) return 0;
  const list = waitingOf(s);
  const turned = 'all' in who ? list : list.filter((w) => w.userId === who.userId);
  const ids = turned.map((w) => w.userId);
  if (ids.length === 0) return 0;
  // A link knock is turned away for good; someone who asked may ask again after ASK_COOLDOWN_MS.
  const forGood = turned.filter((w) => w.source !== 'ask').map((w) => oid(w.userId));
  const asked = turned.filter((w) => w.source === 'ask').map((w) => ({ userId: oid(w.userId), at: new Date() }));
  if (asked.length) await Session.updateOne({ _id: s._id }, { $pull: { askDenied: { userId: { $in: asked.map((a) => a.userId) } } } });
  await Session.updateOne({ _id: s._id }, {
    $pull: { waiting: { userId: { $in: ids.map(oid) } } },
    ...(forGood.length ? { $addToSet: { lobbyDenied: { $each: forGood } } } : {}),
    ...(asked.length ? { $push: { askDenied: { $each: asked } } } : {}),
  });
  const io = getIOSafe();
  for (const id of ids) io?.to(`user:${id}`).emit('meeting-lobby-decision', { sessionId, admitted: false });
  logger.info('Meeting knocks denied', { sessionId, count: ids.length });
  await pushMeetingRoom(sessionId, io);
  return ids.length;
}

/**
 * Change the lock, the waiting room or Ask to join (the controller allows the
 * lock on meetings only). Turning the waiting room off lets in everyone who
 * came by the link; people who asked from the studio address still need a
 * yes. Turning Ask to join off ends the asks waiting (their page reads "none").
 */
export async function setMeetingRoom(sessionId: string, patch: Partial<MeetingRoomSettings>): Promise<MeetingRoomState | null> {
  const set: Record<string, boolean> = {};
  for (const k of ['locked', 'waitingRoom', 'askToJoin'] as const) {
    const v = patch[k];
    if (typeof v === 'boolean') set[`meetingRoom.${k}`] = v;
  }
  const s = await Session.findOneAndUpdate({ _id: sessionId }, { $set: set }, { new: true }).select('meetingRoom programRecording waiting lobbyDenied status');
  if (!s) return null;
  if (patch.askToJoin === false) await Session.updateOne({ _id: s._id }, { $pull: { waiting: { source: 'ask' } } });
  const viaLink = waitingOf(s).filter((w) => w.source !== 'ask').map((w) => w.userId);
  if (patch.waitingRoom === false && viaLink.length) await admit(sessionId, { userIds: viaLink });
  else await pushMeetingRoom(sessionId);
  logger.info('Room changed', { sessionId, ...patch });
  return roomStateOf(s);
}
