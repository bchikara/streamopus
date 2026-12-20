import mongoose from 'mongoose';
import { ReviewerEmail } from '../../models/ReviewerEmail';
import { ShareLink } from '../../models/ShareLink';
import { Comment, type IComment } from '../../models/Comment';
import { isEmail, normEmail } from '../../utils/workspaceRoles';
import { linkState, reviewerIdOf } from '../../utils/reviewToken';
import { open } from '../../utils/secretBox';
import { logger } from '../../utils/logger';
import { sendEmail } from '../emailService';
import { appUrl } from '../email/links';
import { replyMail } from '../email/templates/reviewReply';
import { shareByToken } from './shares';

/**
 * Email for review-link reviewers without an account (Frame.io, Vimeo and
 * Riverside ask guests for an address the same way): opt-in on the review
 * page, per reviewer and link. When someone else replies in a thread the
 * reviewer wrote in, they get one email with the reply's first words and a
 * link back to that thread. Never for their own replies. The address is
 * deleted when they stop it, unsubscribe, or the link is turned off, runs
 * out or goes (`sweepReviewerEmails`, collab tick).
 */

type Id = mongoose.Types.ObjectId;

export class ReplyEmailError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** The open comment link and the reviewer behind this browser key. */
async function reviewerOn(token: unknown, key: unknown): Promise<{ shareId: Id; reviewerId: string }> {
  const found = await shareByToken(token);
  if ('status' in found) throw new ReplyEmailError(found.status, found.message);
  if (found.share.access !== 'comment') throw new ReplyEmailError(403, 'This link is for watching only.');
  const reviewerId = reviewerIdOf(key, String(found.share._id));
  if (!reviewerId) throw new ReplyEmailError(400, 'Open the review page again in this browser.');
  return { shareId: found.share._id as Id, reviewerId };
}

const masked = (email: string): string => email.replace(/^(.)(.*)(@.*)$/, (_m, a: string, b: string, d: string) => `${a}${'*'.repeat(Math.min(6, b.length))}${d}`);

export async function getReplyEmail(token: unknown, key: unknown): Promise<{ email: string | null }> {
  const r = await reviewerOn(token, key);
  const row = await ReviewerEmail.findOne(r).select('email').lean<{ email: string }>();
  return { email: row ? masked(row.email) : null };
}

/** PUT {email}: hear about replies to my comments on this link. */
export async function setReplyEmail(token: unknown, key: unknown, raw: unknown): Promise<{ email: string }> {
  const r = await reviewerOn(token, key);
  if (!isEmail(raw)) throw new ReplyEmailError(400, 'Enter an email address.');
  const email = normEmail(raw);
  await ReviewerEmail.updateOne(r, { $set: { email }, $setOnInsert: r }, { upsert: true });
  return { email: masked(email) };
}

export async function stopReplyEmail(token: unknown, key: unknown): Promise<void> {
  await ReviewerEmail.deleteOne(await reviewerOn(token, key));
}

/**
 * A reply landed (services/review/commentNotify.ts): every reviewer without an
 * account who wrote in that thread on this link and opted in hears about it,
 * except whoever wrote the reply. Resolves always.
 */
export async function emailReviewers(t: { title: string }, c: Pick<IComment, '_id' | 'parentId' | 'body' | 'author'>): Promise<number> {
  try {
    if (!c.parentId) return 0;
    const thread = await Comment.find({ $or: [{ _id: c.parentId }, { parentId: c.parentId }], 'author.reviewerId': { $exists: true } }).select('author').lean<Array<{ author: { reviewerId?: string; shareId?: Id } }>>();
    const authors = new Map<string, Id>();
    for (const x of thread) if (x.author.reviewerId && x.author.shareId && x.author.reviewerId !== c.author.reviewerId) authors.set(`${x.author.shareId}:${x.author.reviewerId}`, x.author.shareId);
    let sent = 0;
    for (const [k, shareId] of authors) {
      const reviewerId = k.split(':')[1];
      const row = await ReviewerEmail.findOne({ shareId, reviewerId }).lean<{ _id: Id; email: string }>();
      const share = row ? await ShareLink.findById(shareId).select('sealed expiresAt revokedAt').lean<{ sealed: string; expiresAt?: Date; revokedAt?: Date }>() : null;
      if (!row || !share || linkState(share, Date.now()) !== 'open') continue;
      const url = appUrl(`/review/${open(share.sealed)}?comment=${String(c.parentId)}`);
      await sendEmail({ kind: 'review_reply', to: row.email, ...replyMail({ who: c.author.name || 'Someone', what: t.title, reply: c.body, url }), unsubscribe: { t: 'reviewer', id: String(row._id) } });
      sent++;
    }
    return sent;
  } catch (error) {
    logger.warn('Reviewer reply email skipped', { error: (error as Error).message });
    return 0;
  }
}

/** Addresses whose link was turned off, ran out or is gone: deleted (collab tick). */
export async function sweepReviewerEmails(now = Date.now()): Promise<number> {
  const ids = (await ReviewerEmail.distinct('shareId')) as Id[];
  const shares = await ShareLink.find({ _id: { $in: ids } }).select('expiresAt revokedAt').lean<Array<{ _id: Id; expiresAt?: Date; revokedAt?: Date }>>();
  const live = new Set(shares.filter((s) => linkState(s, now) === 'open').map((s) => String(s._id)));
  const dead = ids.filter((id) => !live.has(String(id)));
  if (!dead.length) return 0;
  return (await ReviewerEmail.deleteMany({ shareId: { $in: dead } })).deletedCount ?? 0;
}
