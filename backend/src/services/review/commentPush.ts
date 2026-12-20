import type { Server } from 'socket.io';
import { logger } from '../../utils/logger';
import { socketRef } from '../socketRef';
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

/** Closes every review page open on a link (revoked, or its password changed): they ask again over REST. */
export function closeLinkSockets(shareId: string, reason: 'revoked' | 'password', io: Server | null = socketRef()): void {
  if (!io) return;
  try {
    io.to(linkRoom(shareId)).emit('review:closed', { reason });
    io.in(linkRoom(shareId)).disconnectSockets(true);
  } catch (error) {
    logger.warn('Closing review sockets failed', { error: (error as Error).message });
  }
}
