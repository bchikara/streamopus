import type { Server, Socket } from 'socket.io';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { clientAddress } from '../utils/clientIp';
import { looksLikeToken } from '../utils/watchToken';
import { openByToken } from '../services/webinarWatch';
import { personRoomOf, roomOf } from '../services/audience/push';
import { registerAudienceHandlers } from './handlers/audienceHandlers';

/**
 * Watch pages of the view-only audience connect with the registrant's watch
 * link instead of an account: `auth: { watch: <token> }`. Such a socket is
 * bound to that one registrant and session, joins the audience rooms, and
 * gets only the audience handlers (socket/handlers/audienceHandlers.ts),
 * never a studio one. Failed links are counted per address, like overlay
 * links, so the socket is no faster way to guess them than the REST read.
 */

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 30;
const fails = new Map<string, { n: number; until: number }>();

function tooMany(ip: string, now: number): boolean {
  const f = fails.get(ip);
  return Boolean(f && f.until > now && f.n >= MAX_FAILS);
}

function countFail(ip: string, now: number): void {
  const f = fails.get(ip);
  if (!f || f.until <= now) fails.set(ip, { n: 1, until: now + WINDOW_MS });
  else f.n++;
  if (fails.size > 10_000) for (const [k, v] of fails) if (v.until <= now) fails.delete(k);
}

export interface AudienceIdentity { registrantId: string; sessionId: string; webinarId: string; name: string }

/** The watch link a handshake carries, if it is an audience socket at all. */
export function watchTokenOf(socket: Pick<Socket, 'handshake'>): string | null {
  const raw = (socket.handshake.auth as { watch?: unknown } | undefined)?.watch;
  return raw === undefined ? null : typeof raw === 'string' ? raw : '';
}

/** Accept an audience socket (sets socket.data.audience) or refuse it with an error for the client. */
export async function authAudienceSocket(socket: Socket, token: string): Promise<Error | null> {
  const ip = clientAddress(socket.handshake.address, socket.handshake.headers['x-forwarded-for'], env.TRUST_PROXY);
  const now = Date.now();
  if (tooMany(ip, now)) return new Error('Too many attempts');
  const o = looksLikeToken(token) ? await openByToken(token) : null;
  if (!o) { countFail(ip, now); return new Error('Watch link not found'); }
  const identity: AudienceIdentity = { registrantId: String(o.r._id), sessionId: String(o.session._id), webinarId: String(o.w._id), name: o.r.name };
  socket.data.audience = identity;
  return null;
}

export const audienceOfSocket = (socket: Pick<Socket, 'data'>): AudienceIdentity | null => {
  const a = (socket.data as { audience?: unknown }).audience;
  return a && typeof a === 'object' ? a as AudienceIdentity : null;
};

export const isAudienceSocket = (socket: Pick<Socket, 'data'>): boolean => audienceOfSocket(socket) !== null;

/** On connection: an audience socket joins its rooms and gets its own handlers only. True when it was one. */
export function joinAudienceSocket(io: Server, socket: Socket): boolean {
  const who = audienceOfSocket(socket);
  if (!who) return false;
  void socket.join([roomOf(who.sessionId), personRoomOf(who.registrantId)]);
  registerAudienceHandlers(io, socket, who);
  logger.debug('Audience watch page connected', { socketId: socket.id });
  return true;
}
