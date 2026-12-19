import mongoose from 'mongoose';
import User from '../../models/User';
import { logger } from '../../utils/logger';
import { startTrialIfMissing } from '../billing/entitlements';

/**
 * When Cue last saw an account signed in (User.lastActiveAt), for the
 * win-back email only. Written on sign-in and on the sign-in refresh a tab
 * does every few minutes, at most once every 12 hours (one conditional
 * write), fire-and-forget so it never slows or fails a sign-in.
 *
 * The same moment starts the 14-day trial of an account made before trials
 * existed (config/plans.ts migration): its clock starts when it is next used,
 * never while it is away. A conditional write, so it starts once.
 */

const EVERY_MS = 12 * 3_600_000;

export function noteActive(userId: unknown, now = new Date()): void {
  const id = userId == null ? '' : String(userId);
  if (!mongoose.Types.ObjectId.isValid(id)) return;
  const stale = new Date(now.getTime() - EVERY_MS);
  User.updateOne({ _id: new mongoose.Types.ObjectId(id), $or: [{ lastActiveAt: { $exists: false } }, { lastActiveAt: { $lt: stale } }] }, { $set: { lastActiveAt: now } })
    .then((r) => (r.modifiedCount ? startTrialIfMissing(id, now) : undefined))
    .catch((e: unknown) => logger.warn('Could not note account activity', { error: String(e) }));
}
