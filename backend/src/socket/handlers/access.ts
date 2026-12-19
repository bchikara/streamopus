import { Socket } from 'socket.io';
import { findSessionRole, type SessionRole } from '../../services/sessionAccess';
import { policyForSession } from '../../services/recordingPolicy';
import { mayControlRecording } from '../../utils/recordingPolicy';

/**
 * Every studio event names a session. The caller's identity comes from the
 * signed-in socket and their role from that exact session's access list,
 * never from the payload, so someone who is host of their own session cannot
 * act on another one. Answers are cached on the socket for a few seconds
 * because chat, typing and media events arrive in bursts.
 */

const TTL_MS = 10_000;

interface Cached { role: SessionRole | null; at: number }

export const socketUserId = (socket: Socket): string | undefined => (socket.data as { userId?: string }).userId;

export async function roleIn(socket: Socket, sessionId: unknown): Promise<SessionRole | null> {
  if (typeof sessionId !== 'string') return null;
  const data = socket.data as { roles?: Map<string, Cached> };
  if (!data.roles) data.roles = new Map();
  const hit = data.roles.get(sessionId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.role;
  const found = await findSessionRole(sessionId, socketUserId(socket));
  const role = found ? found.role : null;
  data.roles.set(sessionId, { role, at: Date.now() });
  return role;
}

/** Host or producer of this session. */
export async function runsSession(socket: Socket, sessionId: unknown): Promise<boolean> {
  const role = await roleIn(socket, sessionId);
  return role === 'host' || role === 'producer';
}

/**
 * May start, stop, pause or count down a take: the host, or a producer unless
 * the webinar's recording policy says host only (utils/recordingPolicy.ts).
 * 'refused' when the caller runs the show but the policy keeps them out, so
 * the handler can say why.
 */
export async function controlsRecording(socket: Socket, sessionId: unknown): Promise<'yes' | 'no' | 'refused'> {
  const role = await roleIn(socket, sessionId);
  if (role !== 'host' && role !== 'producer') return 'no';
  return mayControlRecording(role, await policyForSession(sessionId)) ? 'yes' : 'refused';
}

export async function hostsSession(socket: Socket, sessionId: unknown): Promise<boolean> {
  return (await roleIn(socket, sessionId)) === 'host';
}

/** Drop the cached answer, e.g. after someone is removed from the session. */
export function forgetRole(socket: Socket, sessionId: string): void {
  (socket.data as { roles?: Map<string, Cached> }).roles?.delete(sessionId);
}
