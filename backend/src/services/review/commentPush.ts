import type { Server } from 'socket.io';
import { logger } from '../../utils/logger';
import { socketRef } from '../socketRef';
import { ShareLink } from '../../models/ShareLink';
import type { Target } from './targets';

/**
 * Live comment push (tracker collab-comment-live-push). Frame.io and Figma
 * show a new comment where you are, without a reload. A change is announced
 * as a NUDGE only: `comments:changed { kind, id }`. No comment text ever goes
 * over the socket; each page reads the comments again over REST, which runs
 * the same access checks and filters (internal comments never reach a guest).
 *
 * Two rooms per comment stream:
 * - team:   signed-in sockets that passed the owner check of the comment
 *           routes (`comments:watch`, socket/handlers/commentWatchHandlers.ts);
 * - guests: review-link sockets (socket/reviewSocket.ts), bound at handshake
 *           to one link and its stream.
 * Internal comments are announced to the team room only, so a guest cannot
 * even tell one was written. A link's own room (`review-link:<id>`) lets the
 * owner close every page of a link at once (revoke, new password).
 */

/** Why a review page was closed: the page reads again and shows the closed page, the password box, or simply reconnects. */
export type CloseReason = 'revoked' | 'password' | 'changed' | 'closed';

export type CommentChange = 'new' | 'reply' | 'resolved' | 'reopened' | 'edited' | 'deleted';

/** The stream as the browser names it: take:<recordingId>, edit:<editId>, export:<exportId>. */
export const streamKeyOf = (t: Pick<Target, 'stream' | 'streamId' | 'recordingId'>): string => `${t.stream}:${String(t.stream === 'take' ? t.recordingId : t.streamId ?? t.recordingId)}`;
export const teamRoom = (key: string): string => `comments:t:${key}`;
export const guestRoom = (key: string): string => `comments:g:${key}`;
export const linkRoom = (shareId: string): string => `review-link:${shareId}`;

/** Tells the pages showing this stream that its comments changed. Best effort: a failure never fails the write. */
export function pushCommentChange(t: Pick<Target, 'stream' | 'streamId' | 'recordingId'>, change: { kind: CommentChange; id: string; internal?: boolean }, io: Server | null = socketRef()): void {
  if (!io) return;
  try {
    const key = streamKeyOf(t);
    io.to(teamRoom(key)).emit('comments:changed', { stream: key, kind: change.kind, id: change.id });
    if (!change.internal) io.to(guestRoom(key)).emit('comments:changed', { kind: change.kind, id: change.id });
  } catch (error) {
    logger.warn('Comment push failed', { error: (error as Error).message });
  }
}

/** Closes every review page open on a link (revoked, expiry or password changed, trashed, taken down): they ask again over REST. */
export function closeLinkSockets(shareId: string, reason: CloseReason, io: Server | null = socketRef()): void {
  if (!io) return;
  try {
    io.to(linkRoom(shareId)).emit('review:closed', { reason });
    io.in(linkRoom(shareId)).disconnectSockets(true);
  } catch (error) {
    logger.warn('Closing review sockets failed', { error: (error as Error).message });
  }
}

/** Closes the open review pages of every link matching `filter` (a take or edit going to the Trash or taken down, an owner suspended). */
export async function closeLinksWhere(filter: Record<string, unknown>, reason: CloseReason = 'closed', io: Server | null = socketRef()): Promise<void> {
  if (!io) return;
  try {
    const ids = await ShareLink.find(filter).select('_id').limit(2000).lean<Array<{ _id: unknown }>>();
    for (const r of ids) closeLinkSockets(String(r._id), reason, io);
  } catch (error) {
    logger.warn('Closing review sockets failed', { error: (error as Error).message });
  }
}
