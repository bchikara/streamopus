import { randomUUID } from 'node:crypto';
import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import SessionStateService from '../../services/SessionStateService';
import { listLiveStreams } from '../../services/liveStreams';
import { changeBreakouts, emitBreakouts, presentGuests, readBreakouts, recordingBlocksRooms, type EmitContext } from '../../services/breakouts';
import {
  autoAssign, bringBack, chooseRoom, createDraft, mayAct, movePerson, openRooms, setBroadcast, updateDraft, viewFor, visitRoom,
  type BreakoutAction, type BreakoutState, type Outcome,
} from '../../utils/breakouts';
import { saveMeetingCrew } from '../../services/meetingReaders';
import { roleIn, socketUserId } from './access';

/**
 * Breakout rooms (utils/breakouts.ts holds every rule; services/breakouts.ts
 * the store, timer and token scoping). Events, each checked against the
 * caller's role in that session:
 *   breakout:sync        anyone: their view now (late join, reconnect, timer ran out)
 *   breakout:setup       crew: rooms (names), allowChoose, minutes; a draft, or changes it
 *   breakout:assign      crew: split the guests in the studio evenly
 *   breakout:move        crew: one guest to a room, or back to the main room (roomId null)
 *   breakout:open        crew: open the rooms (refused while recording)
 *   breakout:visit       crew: go to a room yourself, or back (roomId null)
 *   breakout:broadcast   crew: one message to every room
 *   breakout:bring-back  crew: 60 s countdown, then everyone returns
 *   breakout:close       crew: discard a draft, or end the rooms at once
 *   breakout:choose      guest: pick a room when choosing is on
 */

interface Payload { sessionId?: unknown; [key: string]: unknown }

async function namesOf(sessionId: string): Promise<Map<string, string>> {
  const list = await SessionStateService.getActiveParticipants(sessionId);
  return new Map(list.filter((p) => p.userId).map((p) => [String(p.userId), p.name]));
}

async function context(io: Server, sessionId: string): Promise<EmitContext> {
  const guests = await presentGuests(io, sessionId, namesOf);
  const mainLive = await listLiveStreams(sessionId).then((s) => s.length > 0).catch(() => false);
  return { guests, mainLive };
}

const refuse = (socket: Socket, sessionId: string, message: string) => socket.emit('breakout:error', { sessionId, message });



/** One step: what it does to the state, given who asked and who is in the studio. */
interface StepInput { p: Payload; me: string; ctx: EmitContext; sessionId: string; recording: boolean }

function step(action: BreakoutAction, cur: BreakoutState | null, now: number, { p, me, ctx, sessionId, recording }: StepInput): Outcome | { ok: true; state: null } {
  const roomId = typeof p.roomId === 'string' ? p.roomId : null;
  const opts = { allowChoose: p.allowChoose, minutes: p.minutes };
  if (action === 'setup') return cur ? updateDraft(cur, p.rooms, opts) : createDraft(sessionId, p.rooms, opts);
  if (action === 'close') return { ok: true, state: null };
  if (!cur) return { ok: false, message: 'Make the rooms first.' };
  switch (action) {
    case 'assign': return autoAssign(cur, ctx.guests.map((g) => g.userId));
    case 'move': return typeof p.userId === 'string' && /^[0-9a-f]{24}$/.test(p.userId) ? movePerson(cur, p.userId, roomId) : { ok: false, message: 'Choose who to move.' };
    case 'open': return openRooms(cur, now, recording);
    case 'visit': return visitRoom(cur, me, roomId);
    case 'broadcast': return setBroadcast(cur, p.text, randomUUID(), now);
    case 'bring-back': return bringBack(cur, now);
    case 'choose': return chooseRoom(cur, me, p.roomId, ctx.guests.length);
    default: return { ok: false, message: 'Unknown action.' };
  }
}

async function onAction(io: Server, socket: Socket, action: BreakoutAction, p: Payload): Promise<void> {
  const sessionId = typeof p.sessionId === 'string' ? p.sessionId : '';
  const me = socketUserId(socket);
  const role = await roleIn(socket, sessionId);
  if (!me || !role) return;
  if (!mayAct(role, action)) { refuse(socket, sessionId, 'Only the host or a producer can run breakout rooms.'); return; }
  const ctx = await context(io, sessionId);
  if (action === 'sync') {
    const state = await readBreakouts(sessionId);
    await emitBreakouts(io, sessionId, state, ctx);
    // Straight to the caller too: a tab still joining is not in the studio room yet.
    socket.emit('breakout:state', { sessionId, view: state ? viewFor(state, me, role, ctx) : null });
    return;
  }
  // The recording check reads Mongo first; the change itself is one atomic read-modify-write.
  const recording = action === 'open' ? await recordingBlocksRooms(sessionId) : false;
  const out = await changeBreakouts(sessionId, (cur, now) => step(action, cur, now, { p, me, ctx, sessionId, recording }));
  if (!out.ok) { refuse(socket, sessionId, out.message); return; }
  if (action === 'open') {
    logger.info('Breakout rooms opened', { sessionId, rooms: out.state?.rooms.length ?? 0 });
    // A meeting keeps who its co-hosts were now (services/meetingReaders.ts), in case it never ends cleanly.
    await saveMeetingCrew({ sessionId, status: 'live' }, sessionId).catch((e: unknown) => logger.warn('Meeting crew not saved', { sessionId, error: (e as Error).message }));
  }
  await emitBreakouts(io, sessionId, out.state, ctx);
}

const ACTIONS: BreakoutAction[] = ['sync', 'setup', 'assign', 'move', 'open', 'visit', 'broadcast', 'bring-back', 'close', 'choose'];

export function registerBreakoutHandlers(io: Server, socket: Socket): void {
  for (const action of ACTIONS) {
    socket.on(`breakout:${action}`, (p: Payload) => {
      if (!p || typeof p.sessionId !== 'string') return;
      onAction(io, socket, action, p).catch((error: Error) => logger.error(`breakout:${action} failed`, { sessionId: p.sessionId, error: error.message }));
    });
  }
}
