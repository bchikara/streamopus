import mongoose from 'mongoose';
import { SocialAccount } from '../../models/SocialAccount';
import { SocialPost } from '../../models/SocialPost';
import { notify } from '../notify';
import { logger } from '../../utils/logger';
import { PLATFORM_NAME, type SocialPlatform } from './types';

/**
 * Lost access to a connected account (the platform refused the token and
 * the refresh, or the connection simply ran out) never goes unnoticed:
 * Buffer and Later both pause the account's queue, put a "Reconnect" banner
 * on the queue and email the people whose posts are affected. Here the
 * account goes to `reconnect` once (a conditional write, so many failing
 * posts make one alert), and the person who connected it plus everyone with
 * a post waiting on it get an inbox line and, unless they turned it off in
 * Settings > Notifications, an email (kind account_reconnect). Never throws.
 */

type Id = mongoose.Types.ObjectId;

const PENDING = ['scheduled', 'waiting', 'uploading', 'processing'];

/** The posts still to go out on this account (held or not). */
export async function pendingOn(accountId: unknown): Promise<number> {
  return SocialPost.countDocuments({ accountId, status: { $in: PENDING } });
}

/** Who hears about an account: whoever connected it and whoever has a post waiting on it. */
export async function peopleOf(acc: { _id: unknown; userId: unknown }): Promise<string[]> {
  const authors = await SocialPost.distinct('userId', { accountId: acc._id, status: { $in: PENDING } });
  return [...new Set([String(acc.userId), ...authors.map(String)])];
}

const waitingLine = (n: number): string => (n === 0 ? '' : n === 1 ? ' One post is waiting; it stays in the queue and goes out once you reconnect.' : ` ${n} posts are waiting; they stay in the queue and go out once you reconnect.`);

/** The account's people hear that Cue lost access, once per loss. */
async function tellLost(acc: { _id: Id; userId: Id; platform: SocialPlatform; name: string }, reason: string, lostAt: Date): Promise<void> {
  const platform = PLATFORM_NAME[acc.platform];
  const waiting = await pendingOn(acc._id);
  for (const userId of await peopleOf(acc)) {
    await notify(userId, 'account_reconnect', {
      title: `Reconnect ${platform}: Cue can no longer post to ${acc.name}`,
      body: `${reason}${waitingLine(waiting)}`,
      link: `/dashboard/publish?reconnect=${String(acc._id)}`,
      dedupeKey: `account_reconnect:${String(acc._id)}:${lostAt.getTime()}`,
    });
  }
}

/**
 * Marks the account as needing a reconnect with the reason in plain words.
 * Only the first caller of a loss changes it and sends the alert.
 */
export async function markAccountLost(accountId: unknown, reason: string): Promise<void> {
  try {
    const lostAt = new Date();
    const acc = await SocialAccount.findOneAndUpdate(
      { _id: accountId, status: 'connected' },
      { $set: { status: 'reconnect', lastError: reason, lostAt } },
      { new: true },
    ).select('userId platform name').lean<{ _id: Id; userId: Id; platform: SocialPlatform; name: string }>();
    if (!acc) {
      // Already lost: keep the newest reason on the row.
      await SocialAccount.updateOne({ _id: accountId, status: 'reconnect' }, { $set: { lastError: reason } });
      return;
    }
    logger.info('Social account needs reconnecting', { accountId: String(acc._id), platform: acc.platform });
    await tellLost(acc, reason, lostAt);
  } catch (error) {
    logger.warn('Account loss not recorded', { accountId: String(accountId), error: (error as Error).message });
  }
}
