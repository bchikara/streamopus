import { Server, Socket } from 'socket.io';
import mongoose from 'mongoose';
import { logger } from '../../utils/logger';
import { findSessionRole, roleInSession, type SessionRole } from '../../services/sessionAccess';
import { broadcastStage } from '../../services/stageState';
import { applyToRoom, guestCanIn } from '../../services/guestPermissions';
import {
  bringOnFromQueue, clearUnmuteAsks, isStreaming, setHand, setPresenterFlag, setSpotlight, writeRehearsal,
} from '../../services/attendeeState';
import { mayUse, muteAllTargets, type Control } from '../../utils/attendeeControls';
import { endRehearsal, readRehearsal, startRehearsal } from '../../utils/rehearsal';
import type { ISession } from '../../models/Session';

/**
 * Rehearsal and the host's attendee controls: lower a hand, bring someone on
 * stage from the hand queue, Mute all, Spotlight, Presenter. Every event is
 * checked against the caller's role in the session it names
 * (utils/attendeeControls.ts mayUse); refusals answer on `stage-error`, which
 * the studio shows as a calm one-line notice. Each change goes out with the
 * stage state, so late joiners get it with their first stage-state.
 */

interface Payload { sessionId?: unknown; userId?: unknown }

const callerOf = (socket: Socket): string | undefined => (socket.data as { userId?: string }).userId;
const deny = (socket: Socket, message: string): void => { socket.emit('stage-error', { message }); };

interface Checked { session: ISession; actor: SessionRole; target: SessionRole | null; targetId: string | null }

/** The caller's and the target's roles in the named session, if this control is allowed for them. */
async function check(socket: Socket, p: Payload, control: Control, needsTarget: boolean): Promise<Checked | null> {
  const me = callerOf(socket);
  if (typeof p?.sessionId !== 'string' || !me) return null;
  const found = await findSessionRole(p.sessionId, me);
  if (!found) return null;
  const targetId = typeof p.userId === 'string' && mongoose.Types.ObjectId.isValid(p.userId) ? p.userId : null;
  if (needsTarget && !targetId) return null;
  const target = targetId ? roleInSession(found.session, targetId) : null;
  if (needsTarget && !target) return null;
  if (!mayUse({ control, actor: found.role, target, self: targetId === me })) return null;
  return { session: found.session, actor: found.role, target, targetId };
}

function guarded(name: string, run: (p: Payload) => Promise<void>) {
  return async (p: Payload) => {
    try {
      await run(p);
    } catch (error) {
      logger.error(`${name} failed`, { sessionId: typeof p?.sessionId === 'string' ? p.sessionId : undefined, error: (error as Error).message });
    }
  };
}

function registerRehearsal(io: Server, socket: Socket): void {
  socket.on('rehearsal:start', guarded('rehearsal:start', async (p: Payload & { record?: unknown }) => {
    const c = await check(socket, p, 'rehearsal', false);
    if (!c) return deny(socket, 'Only the host or a producer can start a rehearsal.');
    const sessionId = String(c.session._id);
    const verdict = startRehearsal({
      current: readRehearsal(c.session.rehearsal), live: await isStreaming(sessionId),
      recording: Boolean(c.session.recordingActive), record: p.record === true, now: Date.now(),
    });
    if (!verdict.ok) return deny(socket, verdict.message);
    await writeRehearsal(sessionId, verdict.value);
    await broadcastStage(io, sessionId);
    logger.info('Rehearsal started', { sessionId, record: verdict.value.record, by: callerOf(socket) });
  }));

  socket.on('rehearsal:end', guarded('rehearsal:end', async (p: Payload) => {
    const c = await check(socket, p, 'rehearsal', false);
    if (!c) return deny(socket, 'Only the host or a producer can end the rehearsal.');
    await writeRehearsal(String(c.session._id), endRehearsal());
    await broadcastStage(io, String(c.session._id));
  }));
}

function registerHands(io: Server, socket: Socket): void {
  socket.on('hand:lower', guarded('hand:lower', async (p: Payload) => {
    const c = await check(socket, p, 'lower-hand', true);
    if (!c || !c.targetId) return deny(socket, 'Only the host or a producer can lower someone else’s hand.');
    const sessionId = String(c.session._id);
    await setHand(sessionId, c.targetId, false);
    io.to(`studio:${sessionId}`).emit('participant-raise-hand-changed', { socketId: '', participantId: '', userId: c.targetId, hasRaisedHand: false });
    await broadcastStage(io, sessionId);
  }));

  socket.on('hand:bring-on', guarded('hand:bring-on', async (p: Payload) => {
    const c = await check(socket, p, 'bring-on', true);
    if (!c || !c.targetId) return deny(socket, 'Only guests can be brought on stage, by the host or a producer.');
    const sessionId = String(c.session._id);
    await bringOnFromQueue(sessionId, c.targetId);
    io.to(`studio:${sessionId}`).emit('participant-raise-hand-changed', { socketId: '', participantId: '', userId: c.targetId, hasRaisedHand: false });
    await broadcastStage(io, sessionId);
  }));
}

function registerModeration(io: Server, socket: Socket): void {
  socket.on('participants:mute-all', guarded('participants:mute-all', async (p: Payload) => {
    const c = await check(socket, p, 'mute-all', false);
    if (!c) return deny(socket, 'Only the host or a producer can mute everyone.');
    const sessionId = String(c.session._id);
    const crew = (c.session.crew ?? []).map((x) => ({ userId: String(x.userId), role: x.role }));
    const targets = muteAllTargets({ hostId: String(c.session.userId), crew, caller: String(callerOf(socket)) });
    for (const id of targets) io.to(`user:${id}`).emit('host-mute-request', { sessionId, kind: 'mic' });
    await clearUnmuteAsks(sessionId, targets);
    await broadcastStage(io, sessionId);
    logger.info('Muted all guests', { sessionId, count: targets.length, by: callerOf(socket) });
  }));

  // Large meetings (Zoom's "Stop video" for everyone): every guest's camera goes off; each turns it on again themselves.
  socket.on('participants:video-off-all', guarded('participants:video-off-all', async (p: Payload) => {
    const c = await check(socket, p, 'video-off-all', false);
    if (!c) return deny(socket, 'Only the host or a producer can turn off everyone’s video.');
    const sessionId = String(c.session._id);
    const crew = (c.session.crew ?? []).map((x) => ({ userId: String(x.userId), role: x.role }));
    const targets = muteAllTargets({ hostId: String(c.session.userId), crew, caller: String(callerOf(socket)) });
    for (const id of targets) io.to(`user:${id}`).emit('host-mute-request', { sessionId, kind: 'camera' });
    logger.info('Turned off every guest video', { sessionId, count: targets.length, by: callerOf(socket) });
  }));

  socket.on('spotlight:set', guarded('spotlight:set', async (p: Payload) => {
    const clearing = p?.userId === null;
    const c = await check(socket, p, clearing ? 'clear-spotlight' : 'spotlight', !clearing);
    if (!c) return deny(socket, 'Only the host or a producer can spotlight someone on stage.');
    const sessionId = String(c.session._id);
    // A meeting has no stage: anyone seated may be spotlit for everyone (Zoom's Spotlight).
    const onStage = c.session.kind === 'meeting' || (c.session.stage ?? []).map(String).includes(c.targetId ?? '');
    if (c.targetId && c.target !== 'host' && !onStage) return deny(socket, 'Bring them on stage first, then spotlight them.');
    await setSpotlight(sessionId, c.targetId);
    await broadcastStage(io, sessionId);
  }));

  socket.on('presenter:set', guarded('presenter:set', async (p: Payload & { on?: unknown }) => {
    const c = await check(socket, p, 'presenter', true);
    if (!c || !c.targetId) return deny(socket, 'Only a guest can be made a presenter, by the host or a producer.');
    const sessionId = String(c.session._id);
    const on = p.on === true;
    await setPresenterFlag(sessionId, c.targetId, on);
    // The media server enforces it: their grant gains or loses the screen sources right away.
    await applyToRoom(sessionId, [c.targetId], await guestCanIn(sessionId), on ? [c.targetId] : []);
    io.to(`user:${c.targetId}`).emit('presenter-changed', { sessionId, on });
    await broadcastStage(io, sessionId);
  }));
}

export function registerAttendeeHandlers(io: Server, socket: Socket): void {
  registerRehearsal(io, socket);
  registerHands(io, socket);
  registerModeration(io, socket);
}
