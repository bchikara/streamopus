import mongoose from 'mongoose';
import { SocialAccount } from '../../models/SocialAccount';
import { SocialPost } from '../../models/SocialPost';
import { env } from '../../config/env';
import { currentWorkspace } from '../workspaceAccess';
import { connectionEndsAt } from './expiryWatch';
import { isPublishPlatform, type SocialPlatform } from './types';

/**
 * What Publish shows at the top: per connected account whether posting
 * works, needs a reconnect, or will soon, with the platform's reason in plain
 * words and how many posts are affected (Buffer's queue banner, Later's
 * "Reconnect" chip per profile). One read per page load; the banner and the
 * Settings rows both use it.
 */

type Id = mongoose.Types.ObjectId;

export type AccountState = 'ok' | 'reconnect' | 'expiring';

export interface AccountHealth {
  id: string;
  platform: SocialPlatform;
  name: string;
  state: AccountState;
  /** Plain words: why it needs reconnecting. */
  reason?: string;
  /** When the connection ends, if it does by itself. */
  endsAt?: string;
  /** Posts still to go out on it. */
  pending: number;
  /** Posts held until it is reconnected. */
  held: number;
  /** Posts that failed in the last 7 days and were not tried again. */
  failed: number;
}

interface Row { _id: Id; platform: SocialPlatform; name: string; status: string; lastError?: string; expiresAt: Date; refreshExpiresAt?: Date; refreshSealed?: string }

const WEEK_MS = 7 * 86_400_000;

async function countsBy(match: Record<string, unknown>): Promise<Map<string, number>> {
  const rows = await SocialPost.aggregate<{ _id: Id; n: number }>([{ $match: match }, { $group: { _id: '$accountId', n: { $sum: 1 } } }]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}

/** Pure: an account's state from its row and the clock. */
export function stateOf(r: Pick<Row, 'status' | 'expiresAt' | 'refreshExpiresAt'> & { hasRefresh: boolean }, now: number): { state: AccountState; endsAt: Date | null } {
  const endsAt = connectionEndsAt({ expiresAt: r.expiresAt, refreshExpiresAt: r.refreshExpiresAt, hasRefresh: r.hasRefresh });
  if (r.status === 'reconnect') return { state: 'reconnect', endsAt };
  const soon = endsAt !== null && endsAt.getTime() - now <= env.SOCIAL_EXPIRY_WARN_DAYS * 86_400_000;
  return { state: soon ? 'expiring' : 'ok', endsAt };
}

export async function accountHealth(userId: string, now = Date.now()): Promise<AccountHealth[]> {
  const { ws } = await currentWorkspace(userId);
  const rows = await SocialAccount.find({ workspaceId: ws._id }).select('+refreshSealed platform name status lastError expiresAt refreshExpiresAt').lean<Row[]>();
  const accounts = rows.filter((r) => isPublishPlatform(r.platform));
  const ids = accounts.map((a) => a._id);
  const [pending, held, failed] = await Promise.all([
    countsBy({ accountId: { $in: ids }, status: { $in: ['scheduled', 'waiting', 'uploading', 'processing'] } }),
    countsBy({ accountId: { $in: ids }, hold: 'reconnect', status: { $in: ['scheduled', 'waiting', 'uploading', 'processing'] } }),
    countsBy({ accountId: { $in: ids }, status: 'failed', updatedAt: { $gte: new Date(now - WEEK_MS) } }),
  ]);
  return accounts.map((a) => {
    const id = String(a._id);
    const s = stateOf({ status: a.status, expiresAt: a.expiresAt, refreshExpiresAt: a.refreshExpiresAt, hasRefresh: Boolean(a.refreshSealed) }, now);
    return {
      id, platform: a.platform, name: a.name, state: s.state,
      ...(s.state === 'reconnect' && a.lastError ? { reason: a.lastError } : {}),
      ...(s.endsAt ? { endsAt: s.endsAt.toISOString() } : {}),
      pending: pending.get(id) ?? 0, held: held.get(id) ?? 0, failed: failed.get(id) ?? 0,
    };
  });
}
