import type { Socket } from 'socket.io';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { clientAddress } from '../utils/clientIp';
import { isOverlayTokenShape, overlayRoom } from '../utils/overlayToken';
import { setupByOverlayToken } from '../services/overlayLink';
import { holdOf } from '../services/trust/holds';

/**
 * Overlay link pages (OBS browser sources) connect with the link's secret
 * instead of an account: `auth: { overlay: <token> }`. Such a socket only
 * listens (room overlay:<hash>); it registers no studio handlers and can send
 * nothing. Failed secrets are counted per address so the socket cannot be used
 * to guess them faster than the rate-limited REST read.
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

/** The overlay secret a handshake carries, if it is an overlay socket at all. */
export function overlayTokenOf(socket: Pick<Socket, 'handshake'>): string | null {
  const raw = (socket.handshake.auth as { overlay?: unknown } | undefined)?.overlay;
  return raw === undefined ? null : typeof raw === 'string' ? raw : '';
}

/** Accept an overlay socket (sets socket.data.overlayRoom) or refuse it with an error for the client. */
export async function authOverlaySocket(socket: Socket, token: string): Promise<Error | null> {
  const ip = clientAddress(socket.handshake.address, socket.handshake.headers['x-forwarded-for'], env.TRUST_PROXY);
  const now = Date.now();
  if (tooMany(ip, now)) return new Error('Too many overlay attempts');
  const setup = isOverlayTokenShape(token) ? await setupByOverlayToken(token) : null;
  if (!setup?.overlayHash) { countFail(ip, now); return new Error('Overlay link not found'); }
  // The owner suspended: no live updates either (the REST read answers 410).
  if (await holdOf({ ownerId: setup.userId })) return new Error('Overlay link not available');
  socket.data.overlayRoom = overlayRoom(setup.overlayHash);
  return null;
}

/** On connection: an overlay socket joins its room and gets nothing else. True when it was one. */
export function joinOverlaySocket(socket: Socket): boolean {
  const room = (socket.data as { overlayRoom?: unknown }).overlayRoom;
  if (typeof room !== 'string') return false;
  void socket.join(room);
  logger.debug('Overlay page connected', { socketId: socket.id });
  return true;
}

export const isOverlaySocket = (socket: Pick<Socket, 'data'>): boolean => typeof (socket.data as { overlayRoom?: unknown }).overlayRoom === 'string';
