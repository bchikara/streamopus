import type { Server, Socket } from 'socket.io';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { clientAddress } from '../utils/clientIp';
import { looksLikeToken } from '../utils/reviewToken';
import { shareByToken, targetOfShare } from '../services/review/shares';
import { guestRoom, linkRoom, streamKeyOf } from '../services/review/commentPush';

/**
 * Review pages (/review/<token>) connect with the link's token instead of an
 * account: `auth: { review: <token> }`. Such a socket is bound at handshake
 * to that one link and the comment stream it shows: it joins the stream's
 * guest room and the link's room, registers NO handlers and can send
 * nothing. It hears only nudges (`comments:changed {kind, id}`, never text;
 * services/review/commentPush.ts) and `review:closed`. A link with a password
 * needs the pass cookie the REST unlock set (services/review/linkPassword.ts).
 * Failed tokens are counted per address like overlay links, so the socket is
 * no faster way to guess a link than the rate-limited REST read.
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

interface ReviewIdentity { shareId: string; rooms: string[] }

/** The review token a handshake carries, if it is a review socket at all. */
export function reviewTokenOf(socket: Pick<Socket, 'handshake'>): string | null {
  const raw = (socket.handshake.auth as { review?: unknown } | undefined)?.review;
  return raw === undefined ? null : typeof raw === 'string' ? raw : '';
}

/** Accept a review socket (sets socket.data.review) or refuse it with an error for the client. */
export async function authReviewSocket(socket: Socket, token: string): Promise<Error | null> {
  const ip = clientAddress(socket.handshake.address, socket.handshake.headers['x-forwarded-for'], env.TRUST_PROXY);
  const now = Date.now();
  if (tooMany(ip, now)) return new Error('Too many attempts');
  const found = looksLikeToken(token) ? await shareByToken(token) : null;
  if (!found || 'status' in found) { countFail(ip, now); return new Error('Review link not available'); }
  const target = await targetOfShare(found.share);
  if (!target) return new Error('Review link not available');
  const shareId = String(found.share._id);
  socket.data.review = { shareId, rooms: [guestRoom(streamKeyOf(target)), linkRoom(shareId)] } satisfies ReviewIdentity;
  return null;
}

export const isReviewSocket = (socket: Pick<Socket, 'data'>): boolean => {
  const r = (socket.data as { review?: unknown }).review;
  return Boolean(r && typeof r === 'object');
};

/** On connection: a review socket joins its rooms and gets nothing else. True when it was one. */
export function joinReviewSocket(_io: Server, socket: Socket): boolean {
  if (!isReviewSocket(socket)) return false;
  const who = (socket.data as { review: ReviewIdentity }).review;
  void socket.join(who.rooms);
  logger.debug('Review page connected', { socketId: socket.id });
  return true;
}
