import mongoose from 'mongoose';
import type { Server } from 'socket.io';
import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { env } from '../config/env';
import Session, { ISession } from '../models/Session';
import User from '../models/User';
import Participant from '../models/Participant';
import { logger } from '../utils/logger';
import { participantMetadata } from '../utils/tilePhoto';
import { producerCapVerdict, RECORDING_MESSAGE, roleChangeVerdict, type CrewRole, type ProducerCap, type Verdict } from '../utils/roleChange';
import { findSessionRole } from './sessionAccess';
import { planFor } from './usage';
import { livekitConfig } from './livekitServer';
import { guestSources } from './guestPermissions';
import { broadcastStage, endTalksOf, guestCanOf } from './stageState';
import { clearTalkbacksOf, emitTalkback } from './talkback';
import { producerJoined, producerLeft } from './hostPresence';
import { presenterRoom } from './presenterFeed';
import { emitPrompter, prompterRoom, readPrompterState } from './prompterStore';

/**
 * The host changing a person's seat (utils/roleChange.ts for the rules). The
 * crew entry changes in the database, the person's LiveKit grant changes in
 * the room (producer = microphone only; guest = the guest sources), their
 * sockets move in or out of the control room, and everyone gets the new stage.
 * The person's own studio reloads into its new view when told (frontend
 * components/studio/roles/RoleChangeWatcher.tsx).
 */

/** Producer seats the host's plan gives each session. */
export async function producerCapOf(hostId: string): Promise<ProducerCap> {
  const plan = await planFor(hostId);
  return { enforced: env.USAGE_ENFORCE, limit: plan.producers, planName: plan.name };
}

export const producersIn = (session: Pick<ISession, 'crew'>, except?: string): number =>
  (session.crew ?? []).filter((c) => c.role === 'producer' && String(c.userId) !== except).length;

/** May one more producer sit in this session (the producer link, an invited producer)? */
export async function producerSeatFree(session: Pick<ISession, 'userId' | 'crew'>, userId: string): Promise<Verdict> {
  return producerCapVerdict(await producerCapOf(String(session.userId)), producersIn(session, userId));
}

export interface CrewSeat { userId: string; name: string; role: CrewRole; realAccount: boolean }

/** The host's People menu: each crew member's seat, whether they have a real account, and the producer seats. */
export async function crewSeats(session: ISession): Promise<{ people: CrewSeat[]; producers: { used: number } & ProducerCap }> {
  const crew = session.crew ?? [];
  const users = await User.find({ _id: { $in: crew.map((c) => c.userId) } }).select('provider').lean<Array<{ _id: mongoose.Types.ObjectId; provider?: string }>>();
  const guestIds = new Set(users.filter((u) => u.provider === 'guest').map((u) => String(u._id)));
  const known = new Set(users.map((u) => String(u._id)));
  const people = crew.map((c) => ({ userId: String(c.userId), name: c.name, role: c.role, realAccount: known.has(String(c.userId)) && !guestIds.has(String(c.userId)) }));
  return { people, producers: { used: producersIn(session), ...(await producerCapOf(String(session.userId))) } };
}

function permissionFor(role: CrewRole, session: ISession) {
  const canPublishSources = role === 'producer' ? [TrackSource.MICROPHONE] : guestSources(guestCanOf(session));
  return { canPublish: true, canSubscribe: true, canPublishData: true, canPublishSources };
}

/** The live grant and the role in the participant's metadata; a producer's camera and screen are refused from now on. */
async function applyToRoom(session: ISession, userId: string, role: CrewRole): Promise<void> {
  const sessionId = String(session._id);
  try {
    const { apiKey, apiSecret, host } = livekitConfig();
    // The metadata is replaced whole, so the tile photo is written again with the new role.
    const user = await User.findById(userId).select('picture').lean<{ picture?: string | null }>();
    await new RoomServiceClient(host, apiKey, apiSecret).updateParticipant(sessionId, userId, { permission: permissionFor(role, session), metadata: participantMetadata(role, user?.picture) });
  } catch (error) {
    // Not in the video room right now: the token they get on joining carries the new grant.
    logger.debug('Role change: not in the LiveKit room', { sessionId, userId, error: (error as Error).message });
  }
}

/**
 * Every open socket of that person in this session, found through the studio,
 * presenter and personal rooms (a studio tab need not have joined its
 * personal room). Works across the Redis adapter.
 */
async function socketsOf(io: Server, sessionId: string, userId: string) {
  const rooms = [`studio:${sessionId}`, presenterRoom(sessionId), `user:${userId}`];
  const sockets = await io.in(rooms).fetchSockets();
  return sockets.filter((s) => String((s.data as { userId?: string } | undefined)?.userId ?? '') === userId);
}

/**
 * Room membership follows the new seat at once, not at the next reconnect
 * (security review M2): a producer joins the control room and leaves the
 * guests' prompter room; a guest leaves the control room and any presenter
 * tab drops to the guest's projection. The prompter then places the guest in
 * its 'view' room if the script is shared with them.
 */
export async function moveSockets(io: Server, sessionId: string, userId: string, role: CrewRole): Promise<number> {
  const control = `studio:${sessionId}:control`;
  const sockets = await socketsOf(io, sessionId, userId);
  for (const s of sockets) {
    const data = s.data as { roles?: Map<string, unknown>; presenterOf?: Record<string, string> } | undefined;
    data?.roles?.delete(sessionId);
    if (data?.presenterOf?.[sessionId]) data.presenterOf[sessionId] = role;
    if (!s.rooms.has(`studio:${sessionId}`)) continue;
    if (role === 'producer') { s.join(control); s.leave(prompterRoom(sessionId)); } else s.leave(control);
  }
  if (role === 'guest') await emitPrompter(io, sessionId, await readPrompterState(sessionId));
  return sockets.length;
}

async function tellEveryone(io: Server, session: ISession, userId: string, role: CrewRole): Promise<void> {
  const sessionId = String(session._id);
  await endTalksOf(sessionId, userId);
  if (role === 'guest' && await clearTalkbacksOf(sessionId, userId)) await emitTalkback(io, sessionId);
  await moveSockets(io, sessionId, userId, role);
  io.to(`studio:${sessionId}`).emit('participant-role', { sessionId, userId, role });
  io.to(`user:${userId}`).emit('role-changed', { sessionId, role });
  await broadcastStage(io, sessionId);
  if (role === 'producer') producerJoined(io, sessionId); else await producerLeft(io, sessionId);
}

export interface RoleChangeRequest { sessionId: string; callerId: string | undefined; userId: unknown; to: unknown }

/** Changes the seat, or says why not. */
export async function changeRole(io: Server | null, req: RoleChangeRequest): Promise<Verdict> {
  const { sessionId, callerId } = req;
  if ((req.to !== 'producer' && req.to !== 'guest') || typeof req.userId !== 'string' || !mongoose.Types.ObjectId.isValid(req.userId)) {
    return { ok: false, status: 400, code: 'not-crew', message: "Say who and which role: 'producer' or 'guest'" };
  }
  const to: CrewRole = req.to;
  const userId = req.userId;
  const mine = await findSessionRole(sessionId, callerId);
  if (!mine) return { ok: false, status: 404, code: 'not-crew', message: 'Session not found' };
  const { session } = mine;
  const member = session.crew?.find((c) => String(c.userId) === userId);
  const account = to === 'producer' ? await User.findById(userId).select('provider').lean<{ provider?: string }>() : null;
  const verdict = roleChangeVerdict({
    callerRole: mine.role, targetRole: member?.role ?? null, to, recording: Boolean(session.recordingActive),
    realAccount: Boolean(account) && account?.provider !== 'guest', producersNow: producersIn(session, userId), cap: await producerCapOf(String(session.userId)),
  });
  if (!verdict.ok) return verdict;

  const id = new mongoose.Types.ObjectId(userId);
  // recordingActive in the filter: a take that starts between the check and the write still wins.
  const done = await Session.updateOne(
    { _id: session._id, recordingActive: { $ne: true }, 'crew.userId': id },
    { $set: { 'crew.$.role': to }, ...(to === 'producer' ? { $pull: { stage: id, stageAsk: id, mayUnmute: id } } : {}) },
  );
  if (done.modifiedCount === 0) return { ok: false, status: 409, code: 'recording', message: RECORDING_MESSAGE };
  await Participant.updateMany({ sessionId: session._id, userId: id, status: { $ne: 'left' } }, { $set: { role: to } });
  await applyToRoom(session, userId, to);
  if (io) await tellEveryone(io, session, userId, to);
  logger.info('Role changed', { sessionId, userId, to, by: callerId });
  return { ok: true };
}
