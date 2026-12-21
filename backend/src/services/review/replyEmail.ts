import mongoose from 'mongoose';
import { createHash, randomBytes } from 'crypto';
import { reviewPassOk } from './linkPassword';
import { confirmMail } from '../email/templates/reviewReply';
import { isSuppressed, mayConfirmTo, stopByToken, stopTokenFor, toHashOf } from './replyEmailGuard';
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

const CONFIRM_MS = 24 * 3600_000;
const RESEND_MS = 10 * 60_000;
const hash = (v: string): string => createHash('sha256').update(`review-email:${v}`).digest('hex');

/** The open comment link (its password pass too, when it has one) and the reviewer behind this browser key. */
async function reviewerOn(token: unknown, key: unknown, cookieHeader?: string): Promise<{ shareId: Id; reviewerId: string }> {
  const found = await shareByToken(token);
  if ('status' in found) throw new ReplyEmailError(found.status, found.message);
  if (!reviewPassOk(found.share, cookieHeader)) throw new ReplyEmailError(401, 'Enter the link\'s password first.');
  if (found.share.access !== 'comment') throw new ReplyEmailError(403, 'This link is for watching only.');
  const reviewerId = reviewerIdOf(key, String(found.share._id));
  if (!reviewerId) throw new ReplyEmailError(400, 'Open the review page again in this browser.');
  return { shareId: found.share._id as Id, reviewerId };
}

const masked = (email: string): string => email.replace(/^(.)(.*)(@.*)$/, (_m, a: string, b: string, d: string) => `${a}${'*'.repeat(Math.min(6, b.length))}${d}`);

export async function getReplyEmail(token: unknown, key: unknown, cookieHeader?: string): Promise<{ email: string | null; confirmed: boolean }> {
  const r = await reviewerOn(token, key, cookieHeader);
  const row = await ReviewerEmail.findOne(r).select('email confirmedAt').lean<{ email: string; confirmedAt?: Date }>();
  return { email: row ? masked(row.email) : null, confirmed: Boolean(row?.confirmedAt) };
}

/**
 * PUT {email}: hear about replies to my comments on this link, once the
 * address confirms it (double opt-in): stored as pending, and a single-use
 * confirmation link that lasts a day goes to the address. The confirmation
 * email never carries the review link, so typing someone else's address
 * tells them nothing about the work. At most one confirmation email per
 * reviewer and link every 10 minutes, and per address across every link and
 * key (replyEmailGuard.ts: 1 per 10 minutes, 3 a day, none while one to
 * that address on this link is open, never after Stop; 10 an hour per connection). A refused address gets
 * the same answer as a sent one, so the answer says nothing about it.
 */
export async function setReplyEmail(token: unknown, key: unknown, raw: unknown, cookieHeader?: string, ip = 'unknown'): Promise<{ email: string; confirmed: false }> {
  const r = await reviewerOn(token, key, cookieHeader);
  if (!isEmail(raw)) throw new ReplyEmailError(400, 'Enter an email address.');
  const email = normEmail(raw);
  const before = await ReviewerEmail.findOne(r).select('email confirmSentAt').lean<{ email: string; confirmSentAt?: Date }>();
  if (before?.confirmSentAt && Date.now() - before.confirmSentAt.getTime() < RESEND_MS) throw new ReplyEmailError(429, 'A confirmation email went out a moment ago. Check your inbox, or try again in a few minutes.');
  const verdict = await mayConfirmTo(email, r.shareId, ip);
  if (verdict === 'ip') throw new ReplyEmailError(429, 'Too many requests from this connection. Try again later.');
  if (verdict === 'down') throw new ReplyEmailError(503, 'Cue could not take this right now. Try again in a minute.');
  if (verdict === 'quiet') return { email: masked(email), confirmed: false };
  const secret = randomBytes(32).toString('base64url');
  const now = new Date();
  await ReviewerEmail.updateOne(r, {
    $set: { email, toHash: toHashOf(email), confirmHash: hash(secret), confirmExpiresAt: new Date(now.getTime() + CONFIRM_MS), confirmSentAt: now },
    $unset: { confirmedAt: 1 }, $setOnInsert: r,
  }, { upsert: true });
  await sendEmail({ kind: 'review_reply_confirm', to: email, ...confirmMail({ url: appUrl(`/review-email/confirm/${secret}`), stopUrl: appUrl(`/review-email/stop/${stopTokenFor(email)}`) }) });
  return { email: masked(email), confirmed: false };
}

/** POST {token}: the address confirms it; single use, within a day. */
export async function confirmReplyEmail(raw: unknown): Promise<boolean> {
  if (typeof raw !== 'string' || raw.length < 20 || raw.length > 100) return false;
  const pending = await ReviewerEmail.findOne({ confirmHash: hash(raw), confirmExpiresAt: { $gt: new Date() } }).select('toHash').lean<{ toHash?: string }>();
  if (!pending || await isSuppressed(pending.toHash)) return false;
  const done = await ReviewerEmail.updateOne(
    { confirmHash: hash(raw), confirmExpiresAt: { $gt: new Date() } },
    { $set: { confirmedAt: new Date() }, $unset: { confirmHash: 1, confirmExpiresAt: 1 } },
  );
  return done.modifiedCount === 1;
}

/** POST {token}: "Didn't ask for this? Stop these emails" from a confirmation email (replyEmailGuard.ts). */
export const stopConfirmations = stopByToken;

export async function stopReplyEmail(token: unknown, key: unknown, cookieHeader?: string): Promise<void> {
  await ReviewerEmail.deleteOne(await reviewerOn(token, key, cookieHeader));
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
      // Only a confirmed address (double opt-in) ever gets a reply email.
      const row = await ReviewerEmail.findOne({ shareId, reviewerId, confirmedAt: { $exists: true } }).lean<{ _id: Id; email: string }>();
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
  // Addresses never confirmed within a day go too.
  const stale = (await ReviewerEmail.deleteMany({ confirmedAt: { $exists: false }, confirmExpiresAt: { $lte: new Date(now) } })).deletedCount ?? 0;
  if (!dead.length) return stale;
  return stale + ((await ReviewerEmail.deleteMany({ shareId: { $in: dead } })).deletedCount ?? 0);
}
