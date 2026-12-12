import type { Server } from 'socket.io';
import { logger } from '../utils/logger';

/**
 * The crew room (`studio:<id>:control`): the host and producers, who get the
 * crew-only events (stage in full, live state, stream health, viewers, the
 * Stream chat, audience chat, upload reports, the lined-up scene, the
 * prompter's crew view). Someone demoted to guest or removed leaves it at
 * once, on every instance (socket.io adapter `fetchSockets` + remote
 * `leave`), and every instance drops its cached answer of their role
 * (socket/handlers/access.ts roleIn), so a crew handler on another instance
 * cannot pass on a stale 'producer' (bug-demoted-producer-socket-room).
 */

export const crewRoomOf = (sessionId: string): string => `studio:${sessionId}:control`;

const FORGET = 'crew:forget-role';
/** services/presenterFeed.ts presenterRoom (not imported: presenterFeed reads stageView, which reads this file). */
const presenterRoomOf = (sessionId: string): string => `studio:${sessionId}:presenter`;

interface CachedRoles { roles?: Map<string, unknown> }
const userOf = (data: unknown): string => String((data as { userId?: string } | undefined)?.userId ?? '');

/** This instance's own sockets of that person drop their cached role in the session. */
function forgetHere(io: Server, sessionId: string, userId: string): void {
  for (const s of io.of('/').sockets.values()) {
    if (userOf(s.data) === userId) (s.data as CachedRoles).roles?.delete(sessionId);
  }
}

/** Every instance forgets the person's cached role (the Redis adapter carries it; a single instance has no other). */
export function forgetRoleEverywhere(io: Server, sessionId: string, userId: string): void {
  forgetHere(io, sessionId, userId);
  // The plain in-memory adapter (one instance, checks) has no other servers and only warns on serverSideEmit.
  if (io.of('/').adapter.constructor.name === 'Adapter') return;
  try {
    io.serverSideEmit(FORGET, { sessionId, userId });
  } catch (error) {
    logger.debug('Crew role forget not sent to other instances', { sessionId, error: (error as Error).message });
  }
}

let listening = false;

/** Once per process: forget a role when another instance says so. */
export function listenForCrewChanges(io: Server): void {
  if (listening) return;
  listening = true;
  io.on(FORGET, (p: { sessionId?: unknown; userId?: unknown }) => {
    if (typeof p?.sessionId === 'string' && typeof p.userId === 'string') forgetHere(io, p.sessionId, p.userId);
  });
}

/**
 * Every socket of that person in this session, on any instance: found through
 * the crew, studio and presenter rooms and their personal room (a studio tab
 * need not have joined it).
 */
export async function sessionSocketsOf(io: Server, sessionId: string, userId: string) {
  const rooms = [crewRoomOf(sessionId), `studio:${sessionId}`, presenterRoomOf(sessionId), `user:${userId}`];
  const sockets = await io.in(rooms).fetchSockets();
  return sockets.filter((s) => userOf(s.data) === userId);
}

/**
 * Out of the crew room now, on every instance, with the cached role dropped.
 * `also` names more rooms to leave at the same time (a removal: the presenter room).
 * Returns how many sockets were found.
 */
export async function dropFromCrew(io: Server, sessionId: string, userId: string, also: string[] = []): Promise<number> {
  const sockets = await sessionSocketsOf(io, sessionId, userId);
  const crew = crewRoomOf(sessionId);
  for (const s of sockets) {
    (s.data as CachedRoles | undefined)?.roles?.delete(sessionId);
    s.leave(crew);
    for (const r of also) s.leave(r);
  }
  forgetRoleEverywhere(io, sessionId, userId);
  return sockets.length;
}

/** Whether this person may get the crew's copy, from a state that already lists the host and producers. */
export const isCrewIn = (state: { hostId: string; producers: string[] }, userId: string): boolean =>
  Boolean(userId) && (state.hostId === userId || state.producers.includes(userId));
