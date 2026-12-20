import { linkState, type LinkTimes } from '../../utils/reviewToken';

/**
 * Who may do what with review comments and links. Every route asks here
 * (controllers/commentController, shareController, reviewController) after
 * loading the rows, so the rules are one table:
 *
 * - The owner of the take or edit: everything (comment, reply, resolve,
 *   delete any comment, make and revoke links).
 * - Someone else who may open the take or edit in Cue (a workspace member by
 *   role, or whoever the shared access helper lets in: services/review/ownerStreams.ts):
 *   a 'team' actor. Viewers and up read and comment (internal comments too),
 *   change and delete their own; editors and up also resolve threads and
 *   delete any comment. Never manage links.
 * - Someone holding an open link: view; with "view and comment" also comment
 *   and reply, resolve or reopen threads they started, delete their own
 *   comments. A "view only" link never writes. Revoked or expired links: nothing.
 * - Signed-in people holding a link are "members"; reviewers without an
 *   account are known only by their browser key (utils/reviewToken.ts).
 * Pure; checked by __checks__/review-access.check.ts.
 */

export type LinkAccess = 'comment' | 'view';
export interface LinkFacts extends LinkTimes { access: LinkAccess }

export type Actor =
  | { kind: 'owner'; userId: string }
  | { kind: 'team'; userId: string; canEdit: boolean }
  | { kind: 'member'; userId: string; link: LinkFacts }
  | { kind: 'reviewer'; reviewerId: string; link: LinkFacts };

export type Action = 'view' | 'comment' | 'resolve' | 'delete' | 'manage-links';

/** The author of a comment, as stored. */
export interface AuthorFacts { userId?: string | null; reviewerId?: string | null }

const linkOpen = (link: LinkFacts, now: number) => linkState(link, now) === 'open';

/** True when this actor wrote the comment. */
export function isAuthor(actor: Actor, author: AuthorFacts): boolean {
  if (actor.kind === 'reviewer') return Boolean(author.reviewerId) && author.reviewerId === actor.reviewerId;
  return Boolean(author.userId) && author.userId === actor.userId;
}

/**
 * May `actor` do `action`? `comment` is the comment acted on (for resolve: the
 * thread's first comment; for delete: the comment itself).
 */
export function can(actor: Actor, action: Action, now: number, comment?: AuthorFacts): boolean {
  if (actor.kind === 'owner') return true;
  if (actor.kind === 'team') {
    if (action === 'view' || action === 'comment') return true;
    if (action === 'resolve') return actor.canEdit;
    if (action === 'delete') return actor.canEdit || (Boolean(comment) && isAuthor(actor, comment as AuthorFacts));
    return false;
  }
  if (!linkOpen(actor.link, now)) return false;
  switch (action) {
    case 'view': return true;
    case 'comment': return actor.link.access === 'comment';
    case 'resolve':
    case 'delete': return actor.link.access === 'comment' && Boolean(comment) && isAuthor(actor, comment as AuthorFacts);
    case 'manage-links': return false;
    default: return false;
  }
}

/** What the page may offer, sent with the comments so the browser never guesses. */
export function abilities(actor: Actor, now: number): { comment: boolean; resolveAny: boolean; manageLinks: boolean } {
  return { comment: can(actor, 'comment', now), resolveAny: actor.kind === 'owner' || (actor.kind === 'team' && actor.canEdit), manageLinks: can(actor, 'manage-links', now) };
}
