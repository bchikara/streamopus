import mongoose from 'mongoose';
import { Comment, type IComment } from '../../models/Comment';
import { open } from '../../utils/secretBox';
import { notify } from '../notify';
import { linkOfMember } from './people';
import type { Target } from './targets';
import { logger } from '../../utils/logger';
import { slackForComment } from '../collabSlack';
import { emailReviewers } from './replyEmail';

/**
 * Who hears about a new comment (in the inbox, and by email through
 * services/notify.ts, which writes to the outbox in development):
 * - everyone @mentioned (comment_mention);
 * - on a reply, the others in the thread who have an account (comment_reply);
 * - on a new thread by someone else, the owner (comment_new, inbox only unless turned on).
 * Never the author, never twice for one comment. The link opens the owner's
 * editor or Library page, or the review page of a link the person holds.
 */

type Id = mongoose.Types.ObjectId;
const excerpt = (body: string) => (body.length > 140 ? `${body.slice(0, 137)}...` : body);

export interface Recipient { userId: string; kind: 'comment_mention' | 'comment_reply' | 'comment_new' }

/** Pure: who is told what, given the comment, the thread's other account authors and the owner. */
export function recipientsOf(input: { authorId: string | null; mentions: string[]; threadAuthors: string[]; isReply: boolean; ownerId: string }): Recipient[] {
  const out = new Map<string, Recipient['kind']>();
  const add = (id: string, kind: Recipient['kind']) => { if (id && id !== input.authorId && !out.has(id)) out.set(id, kind); };
  for (const id of input.mentions) add(id, 'comment_mention');
  if (input.isReply) for (const id of input.threadAuthors) add(id, 'comment_reply');
  else add(input.ownerId, 'comment_new');
  return [...out].map(([userId, kind]) => ({ userId, kind }));
}

async function linkFor(t: Target, userId: string, commentId: string): Promise<string | undefined> {
  const withComment = (path: string) => `${path}${path.includes('?') ? '&' : '?'}comment=${commentId}`;
  if (userId === t.ownerId) return withComment(t.ownerLink);
  const link = await linkOfMember(t, userId);
  if (!link) return undefined;
  try { return withComment(`/review/${open(link.sealed)}`); } catch { return undefined; }
}

async function threadAuthors(rootId: Id): Promise<string[]> {
  const rows = await Comment.find({ $or: [{ _id: rootId }, { parentId: rootId }], 'author.userId': { $exists: true } }).select('author.userId').lean<Array<{ author: { userId?: Id } }>>();
  return [...new Set(rows.map((r) => String(r.author.userId)))];
}

const TITLES: Record<Recipient['kind'], (who: string, what: string) => string> = {
  comment_mention: (who, what) => `${who} mentioned you on ${what}`,
  comment_reply: (who, what) => `${who} replied on ${what}`,
  comment_new: (who, what) => `${who} commented on ${what}`,
};

/** Resolves (never rejects): a notification can never fail the comment. */
export async function notifyComment(t: Target, c: IComment): Promise<void> {
  try {
    const isReply = Boolean(c.parentId);
    const recipients = recipientsOf({
      authorId: c.author.userId ? String(c.author.userId) : null, mentions: (c.mentions ?? []).map(String),
      threadAuthors: isReply ? await threadAuthors(c.parentId as Id) : [], isReply, ownerId: t.ownerId,
    });
    for (const r of recipients) {
      // An internal comment is for the team: nobody reached only through a review link hears about it.
      if (c.internal && r.userId !== t.ownerId) continue;
      const link = await linkFor(t, r.userId, String(c.parentId ?? c._id));
      if (r.userId !== t.ownerId && !link) continue;
      await notify(r.userId, r.kind, { title: TITLES[r.kind](c.author.name, t.title), body: excerpt(c.body), link, dedupeKey: `${r.kind}:${c._id}` });
    }
    // The workspace's Slack channel, if set (services/collabSlack.ts; never the comment's words).
    void slackForComment(t, c);
    // Reviewers without an account who asked for reply emails on this link (services/review/replyEmail.ts).
    void emailReviewers(t, c);
  } catch (error) {
    logger.warn('Comment notifications skipped', { error: (error as Error).message });
  }
}
