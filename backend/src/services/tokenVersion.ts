import mongoose from 'mongoose';
import User from '../models/User';
import { TrustedDevice } from '../models/TwoFactor';

/**
 * Sign-in tokens carry the account's token version. Resetting the password
 * bumps it, which signs out every device that held an older token (a stolen
 * token stops working), and a deleted account has no version at all. A
 * suspended account (services/trust/suspension.ts) has no valid token either,
 * except a staff "view as" session, which is read only. The answer is cached
 * briefly so a burst of requests costs one lookup.
 */

const TTL_MS = 30_000;
interface Known { version: number | null; suspended: boolean; at: number }
const cache = new Map<string, Known>();

async function current(userId: string): Promise<Known> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit;
  const user = mongoose.Types.ObjectId.isValid(userId)
    ? await User.findById(userId).select('tokenVersion suspension.at').lean<{ tokenVersion?: number; suspension?: { at?: Date | null } }>()
    : null;
  const known = { version: user ? user.tokenVersion ?? 0 : null, suspended: Boolean(user?.suspension?.at), at: Date.now() };
  if (cache.size > 10_000) cache.clear();
  cache.set(userId, known);
  return known;
}

export async function tokenStillValid(userId: string, tv: number | undefined, opts: { viewAs?: boolean } = {}): Promise<boolean> {
  const k = await current(userId);
  if (k.suspended && !opts.viewAs) return false;
  return k.version !== null && k.version === (tv ?? 0);
}

/** Sign this account out everywhere. */
export async function bumpTokenVersion(userId: string): Promise<void> {
  await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
  cache.delete(userId);
  // Remembered two-step devices end with every sign-in (they also carry the version, services/twoStep/gate.ts).
  if (mongoose.Types.ObjectId.isValid(userId)) await TrustedDevice.deleteMany({ userId: new mongoose.Types.ObjectId(userId) });
}

export function forgetTokenVersion(userId: string): void {
  cache.delete(userId);
}
