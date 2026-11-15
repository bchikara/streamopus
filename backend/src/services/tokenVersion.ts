import mongoose from 'mongoose';
import User from '../models/User';

/**
 * Sign-in tokens carry the account's token version. Resetting the password
 * bumps it, which signs out every device that held an older token (a stolen
 * token stops working), and a deleted account has no version at all. The
 * answer is cached briefly so a burst of requests costs one lookup.
 */

const TTL_MS = 30_000;
const cache = new Map<string, { version: number | null; at: number }>();

async function currentVersion(userId: string): Promise<number | null> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.version;
  const user = mongoose.Types.ObjectId.isValid(userId)
    ? await User.findById(userId).select('tokenVersion').lean<{ tokenVersion?: number }>()
    : null;
  const version = user ? user.tokenVersion ?? 0 : null;
  if (cache.size > 10_000) cache.clear();
  cache.set(userId, { version, at: Date.now() });
  return version;
}

export async function tokenStillValid(userId: string, tv: number | undefined): Promise<boolean> {
  const version = await currentVersion(userId);
  return version !== null && version === (tv ?? 0);
}

/** Sign this account out everywhere. */
export async function bumpTokenVersion(userId: string): Promise<void> {
  await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
  cache.delete(userId);
}

export function forgetTokenVersion(userId: string): void {
  cache.delete(userId);
}
