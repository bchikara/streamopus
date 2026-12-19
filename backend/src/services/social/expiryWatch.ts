import mongoose from 'mongoose';
import { env } from '../../config/env';
import { SocialAccount } from '../../models/SocialAccount';
import { notify } from '../notify';
import { runTick } from '../monitoring/jobs';
import { logger } from '../../utils/logger';
import { markAccountLost, peopleOf, pendingOn } from './accountLoss';
import { PLATFORM_NAME, type SocialPlatform } from './types';

/**
 * Warns before a connection runs out, instead of after a post fails
 * (Later: "your Instagram connection expires in 7 days"). A connection ends
 * when its refresh token does (TikTok and LinkedIn say when, about a year;
 * X and Google do not, so they never warn), or, without a refresh token,
 * when its access token does. Within SOCIAL_EXPIRY_WARN_DAYS the account's
 * people get one alert per end date (account_expiring, email on by
 * default); at the end the account is marked for reconnecting
 * (accountLoss.ts), so the next post is held, not failed. Timed loop
 * 'social-expiry' (WORKER_SPECS), hourly.
 */

type Id = mongoose.Types.ObjectId;
const DAY_MS = 86_400_000;
const EVERY_MS = 3600_000;

interface Row { _id: Id; userId: Id; platform: SocialPlatform; name: string; expiresAt: Date; refreshExpiresAt?: Date; refreshSealed?: string; expiryWarnedFor?: Date }

/** When the connection itself ends (null: it renews by itself until revoked). Pure. */
export function connectionEndsAt(a: { expiresAt?: Date; refreshExpiresAt?: Date; hasRefresh: boolean }): Date | null {
  if (a.refreshExpiresAt) return a.refreshExpiresAt;
  if (!a.hasRefresh && a.expiresAt) return a.expiresAt;
  return null;
}

/** Whether to warn now: the end is within the window, and this end was not warned about yet. Pure. */
export function shouldWarn(endsAt: Date | null, warnedFor: Date | undefined, now: number, days = env.SOCIAL_EXPIRY_WARN_DAYS): boolean {
  if (!endsAt) return false;
  const left = endsAt.getTime() - now;
  return left > 0 && left <= days * DAY_MS && warnedFor?.getTime() !== endsAt.getTime();
}

const dayName = (d: Date): string => d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

async function warn(row: Row, endsAt: Date, now: number): Promise<void> {
  const claimed = await SocialAccount.updateOne({ _id: row._id, status: 'connected', expiryWarnedFor: { $ne: endsAt } }, { $set: { expiryWarnedFor: endsAt } });
  if (!claimed.modifiedCount) return;
  const platform = PLATFORM_NAME[row.platform];
  const days = Math.max(1, Math.ceil((endsAt.getTime() - now) / DAY_MS));
  const waiting = await pendingOn(row._id);
  for (const userId of await peopleOf(row)) {
    await notify(userId, 'account_expiring', {
      title: `Reconnect ${platform} within ${days === 1 ? 'a day' : `${days} days`}`,
      body: `${platform} ends Cue's access to ${row.name} on ${dayName(endsAt)}. Reconnect before then so ${waiting ? 'your scheduled posts keep' : 'posts keep'} going out.`,
      link: `/dashboard/publish?reconnect=${String(row._id)}`,
      dedupeKey: `account_expiring:${String(row._id)}:${endsAt.getTime()}`,
    });
  }
}

/** One pass: warn about connections ending soon, mark the ones that ended. */
export async function expiryPass(now = Date.now()): Promise<number> {
  const horizon = new Date(now + env.SOCIAL_EXPIRY_WARN_DAYS * DAY_MS);
  const rows = await SocialAccount.find({
    status: 'connected', platform: { $ne: 'twitch' },
    $or: [{ refreshExpiresAt: { $lte: horizon } }, { refreshSealed: { $exists: false }, expiresAt: { $lte: horizon } }],
  }).select('+refreshSealed userId platform name expiresAt refreshExpiresAt expiryWarnedFor').limit(500).lean<Row[]>();
  for (const row of rows) {
    const endsAt = connectionEndsAt({ expiresAt: row.expiresAt, refreshExpiresAt: row.refreshExpiresAt, hasRefresh: Boolean(row.refreshSealed) });
    if (!endsAt) continue;
    if (endsAt.getTime() <= now) {
      await markAccountLost(row._id, `Cue's access to ${row.name} on ${PLATFORM_NAME[row.platform]} ran out. Reconnect it to keep posting.`);
      continue;
    }
    if (shouldWarn(endsAt, row.expiryWarnedFor, now)) await warn(row, endsAt, now).catch((e: Error) => logger.warn('Expiry warning not sent', { accountId: String(row._id), error: e.message }));
  }
  return rows.length;
}

export function startExpiryWatch(): void {
  const tick = () => void runTick('social-expiry', () => expiryPass());
  setInterval(tick, EVERY_MS).unref();
  setTimeout(tick, 60_000).unref();
}
