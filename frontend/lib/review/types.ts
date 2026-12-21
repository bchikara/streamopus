import type { Shape } from './annotations';

/**
 * Review comments and links (backend services/review/, models/Comment.ts,
 * models/ShareLink.ts). Shapes mirror the backend views.
 */

/** Where a comment shows in an export's file (review page), or why it does not. */
export type Placement = { state: 'placed'; at: number; end?: number } | { state: 'cut' } | { state: 'media-removed' };

export interface ReviewComment {
  id: string; parentId: string | null;
  /** Take seconds, or SOURCE seconds on an edit (map with lib/review/anchors.ts); null on replies. */
  at: number | null; end: number | null;
  body: string;
  author: { name: string; kind: 'owner' | 'member' | 'reviewer'; mine: boolean };
  mentions: Array<{ id: string; name: string }>;
  resolved: boolean; resolvedBy: string | null; createdAt: string; editedAt: string | null;
  place?: Placement;
  canDelete: boolean; canResolve: boolean;
  /** Team only (never sent to a review link); absent on older answers. */
  internal?: boolean;
  /** A drawing on the frame (collab-frame-annotations), first comment of a thread only. */
  shapes?: Shape[];
}

export interface Person { id: string; name: string; owner?: boolean }
export interface Abilities { comment: boolean; resolveAny: boolean; manageLinks: boolean }

export interface CommentSet { comments: ReviewComment[]; people: Person[]; can: Abilities }

export type ShareAccess = 'comment' | 'view';
export interface ShareLinkView {
  id: string; kind: 'take' | 'export'; targetId: string; title: string; url: string | null; access: ShareAccess;
  expiresAt: string | null; state: 'open' | 'expired' | 'revoked'; opens: number; members: number; createdAt: string;
  hasPassword: boolean; allowDownload: boolean;
  /** Follows the edit's newest export (version stack, opt-in). `versionIds`: an unstacked export link's own export plus those the owner attached ("Add to this link"). */
  stack?: boolean; versionIds?: string[];
}

/** A thread as shown: its first comment, its replies, and where it sits on the clock being played. */
export interface ShownThread {
  root: ReviewComment; replies: ReviewComment[];
  /** Seconds on the player's clock; null when the moment is not in what is played. */
  time: number | null; end: number | null;
  state: 'placed' | 'cut' | 'media-removed';
}

/** What a new comment is written at: a moment, or a range (in–out), on the player's clock. */
export interface Moment { at: number; end?: number }
