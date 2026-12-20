import type { Server, Socket } from 'socket.io';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { clientAddress } from '../utils/clientIp';
import { looksLikeToken } from '../utils/reviewToken';
import { shareByToken, targetOfShare } from '../services/review/shares';
import { guestRoom, linkRoom, streamKeyOf, type CloseReason } from '../services/review/commentPush';
import { reviewPassOk } from '../services/review/linkPassword';
import { pickVersion } from '../services/review/versionStack';

/**
 * Review pages (/review/<token>) connect with the link's token instead of an
 * account: `auth: { review: <token> }`. Such a socket is bound at handshake
 * to that one link and the comment stream it shows: it joins the stream's
 * guest room and the link's room, registers NO handlers and can send
 * nothing. It hears only nudges (`comments:changed {kind, id}`, never text;
 * services/review/commentPush.ts) and `review:closed`. A link with a password
 * needs the pass cookie the REST unlock set (services/review/linkPassword.ts).
 *
 * Access is not only checked at the handshake (security review 2026-12-20):
 * - the link is read again right after the rooms are joined (a revoke that
 *   lands between the handshake and the join is not missed);
 * - the socket is closed when the link's end date passes;
 * - every RECHECK_MS the link, its stream and the password pass are read
 *   again, so a trash, takedown, owner suspension or password change that
 *   did not close the pages directly (closeLinkSockets/closeLinksWhere does
 *   on revoke, expiry change, password, trash, takedown and suspension) still
 *   ends access within a minute.
 * Failed tokens are counted per address like overlay links, so the socket is
 * no faster way to guess a link than the rate-limited REST read.
 */

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 30;
const MAX_TIMER_MS = 2 ** 31 - 1;
let recheckMs = 60_000;
const fails = new Map<string, { n: number; until: number }>();

/** Checks shorten the re-check; never called by the app. */
export function setReviewRecheckMsForChecks(ms: number): void { recheckMs = ms; }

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

interface ReviewIdentity { shareId: string; token: string; rooms: string[]; expiresAt: number | null }

/** The review token a handshake carries, if it is a review socket at all. */
export function reviewTokenOf(socket: Pick<Socket, 'handshake'>): string | null {
  const raw = (socket.handshake.auth as { review?: unknown } | undefined)?.review;
  return raw === undefined ? null : typeof raw === 'string' ? raw : '';
}

/** The link this token opens, still usable by this socket (password pass included), with its rooms. */
async function openLink(token: string, cookie: string | undefined): Promise<ReviewIdentity | 'missing' | 'closed' | 'password'> {
  const found = looksLikeToken(token) ? await shareByToken(token) : null;
  if (!found) return 'missing';
  if ('status' in found) return found.status === 404 ? 'missing' : 'closed';
  // A stacked link plays its newest version (services/review/versionStack.ts); every version shares one comment stream.
  const target = (await pickVersion(found.share, null))?.target ?? await targetOfShare(found.share);
  if (!target) return 'closed';
  if (!reviewPassOk(found.share, cookie)) return 'password';
  const shareId = String(found.share._id);
  const expiresAt = found.share.expiresAt ? new Date(found.share.expiresAt).getTime() : null;
  return { shareId, token, rooms: [guestRoom(streamKeyOf(target)), linkRoom(shareId)], expiresAt };
}

/** Accept a review socket (sets socket.data.review) or refuse it with an error for the client. */
export async function authReviewSocket(socket: Socket, token: string): Promise<Error | null> {
  const ip = clientAddress(socket.handshake.address, socket.handshake.headers['x-forwarded-for'], env.TRUST_PROXY);
  const now = Date.now();
  if (tooMany(ip, now)) return new Error('Too many attempts');
  const o = await openLink(token, socket.request.headers.cookie);
  if (o === 'missing') { countFail(ip, now); return new Error('Review link not available'); }
  if (o === 'closed') return new Error('Review link not available');
  if (o === 'password') return new Error('Password needed');
  socket.data.review = o satisfies ReviewIdentity;
  return null;
}

export const isReviewSocket = (socket: Pick<Socket, 'data'>): boolean => {
  const r = (socket.data as { review?: unknown }).review;
  return Boolean(r && typeof r === 'object');
};

function close(socket: Socket, reason: CloseReason): void {
  if (!socket.connected) return;
  socket.emit('review:closed', { reason });
  socket.disconnect(true);
}

/** Reads the link again; closes the socket when it no longer opens (or now opens another stream). */
async function recheck(socket: Socket, who: ReviewIdentity): Promise<void> {
  try {
    const o = await openLink(who.token, socket.request.headers.cookie);
    if (typeof o === 'string') close(socket, o === 'password' ? 'password' : 'closed');
    else if (o.rooms[0] !== who.rooms[0] || o.expiresAt !== who.expiresAt) close(socket, 'changed');
  } catch (error) {
    logger.warn('Review socket re-check failed', { error: (error as Error).message });
  }
}

/** On connection: a review socket joins its rooms and gets nothing else. True when it was one. */
export function joinReviewSocket(_io: Server, socket: Socket): boolean {
  if (!isReviewSocket(socket)) return false;
  const who = (socket.data as { review: ReviewIdentity }).review;
  const timers: Array<ReturnType<typeof setTimeout>> = [];
  void socket.join(who.rooms);
  // A revoke between the handshake and the join emitted to rooms this socket was not in yet.
  void recheck(socket, who);
  if (who.expiresAt !== null) timers.push(setTimeout(() => close(socket, 'closed'), Math.min(MAX_TIMER_MS, Math.max(0, who.expiresAt - Date.now()))));
  const every = setInterval(() => { void recheck(socket, who); }, recheckMs);
  socket.on('disconnect', () => { for (const t of timers) clearTimeout(t); clearInterval(every); });
  logger.debug('Review page connected', { socketId: socket.id });
  return true;
}
