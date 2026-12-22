import mongoose from 'mongoose';
import { WITH_TRASHED } from '../models/trash';
import User from '../models/User';
import Session from '../models/Session';
import RefreshToken from '../models/RefreshToken';
import { Track } from '../models/Track';
import { Project, Recording } from '../models/Project';
import { deleteAccountWithContents } from './accountDeletion';
import { GUEST_INACTIVE_DAYS, GUEST_PHOTO_HOURS, SWEEP_BATCH, SWEEP_EVERY_MS, cutoff, guestExpired, guestPhotoExpired } from '../utils/retention';
import { ownAvatarKey } from '../controllers/avatarController';
import { deleteObject } from './r2Service';
import { sweepBackupCopies } from './backupCopy/retention';
import { sweepEmptyTakes, sweepOrphanSegments, sweepUnfinishedEmptyTakes } from './takeOrphans';
import { purgeOldRegistrants } from './webinarRetention';
import { expireStaleCheckouts } from './payments/ticketSales';
import { expireStaleTips } from './money/tips';
import { expireStaleJoins } from './money/memberships';
import { expireStalePurchases } from './money/purchases';
import { sweepMeetingRetention } from './meetingPolicyAdmin';
import { sweepBillingGrace } from './billing/webhookStore';
import { grantDueRewards } from './growth/conversion';
import { purgeCancelledBookings } from './guestBooking/privacy';
import { logger } from '../utils/logger';
import { runTick } from './monitoring/jobs';

/**
 * The retention sweep (docs/legal/DATA_RETENTION.md): deletes what the
 * schedule promises and nothing else applies on its own. Today that is the
 * account-free guests a join link made, once unused for GUEST_INACTIVE_DAYS
 * and only when nothing of theirs was recorded (a host's show keeps the
 * guest who is in it). Everything else in the schedule is enforced where it
 * lives (TTL indexes, the hourly upload cleanup, the backup job). Meetings
 * a workspace keeps for a set time go here too (services/meetingPolicyAdmin.ts).
 *
 * Started next to the invite reminders in server.ts, the same interval
 * pattern (there is no general job scheduler in the backend). Deleting is
 * idempotent, so two servers running it at once is harmless.
 */

type Id = mongoose.Types.ObjectId;

async function newestSignIn(userId: Id): Promise<Date | null> {
  const row = await RefreshToken.findOne({ userId }).sort({ createdAt: -1 }).select('createdAt').lean<{ createdAt?: Date }>();
  return row?.createdAt ?? null;
}

async function newestSeat(userId: Id): Promise<Date | null> {
  const s = await Session.findOne({ 'crew.userId': userId }).sort({ 'crew.joinedAt': -1 }).select('crew').lean<{ crew?: Array<{ userId: Id; joinedAt?: Date }> }>();
  const mine = (s?.crew ?? []).filter((c) => String(c.userId) === String(userId)).map((c) => c.joinedAt?.getTime() ?? 0);
  return mine.length ? new Date(Math.max(...mine)) : null;
}

/** Where the last pass stopped, so guests that are kept (in a recording) never stall the ones after them. */
let after: Id | null = null;

/** One pass: looks at up to SWEEP_BATCH old guests and deletes the expired ones. Returns how many went. */
export async function sweepInactiveGuests(now = Date.now()): Promise<number> {
  const candidates = await User.find({ provider: 'guest', updatedAt: { $lt: cutoff(now, GUEST_INACTIVE_DAYS) }, ...(after ? { _id: { $gt: after } } : {}) })
    .sort({ _id: 1 }).select('_id provider updatedAt').limit(SWEEP_BATCH).lean<Array<{ _id: Id; provider: string; updatedAt: Date }>>();
  after = candidates.length === SWEEP_BATCH ? candidates[candidates.length - 1]._id : null;
  let deleted = 0;
  for (const u of candidates) {
    const [lastSignIn, lastSeat, track, take, project] = await Promise.all([
      newestSignIn(u._id), newestSeat(u._id), Track.exists({ participantId: u._id }),
      Recording.exists({ 'participants.participantId': u._id }), Project.exists({ userId: u._id }).setOptions(WITH_TRASHED),
    ]);
    if (!guestExpired({ provider: u.provider, updatedAt: u.updatedAt, lastSignIn, lastSeat, hasRecordings: Boolean(track || take), ownsShows: Boolean(project) }, now)) continue;
    if (await deleteAccountWithContents(String(u._id))) deleted++;
  }
  if (deleted) logger.info('Retention: unused guest accounts deleted', { deleted, days: GUEST_INACTIVE_DAYS });
  return deleted;
}

/**
 * A name-only guest's tile photo is for the session they joined: cleared
 * GUEST_PHOTO_HOURS after it was added. The account's change time is left as
 * it was, so clearing the photo never extends the account's own 90 days.
 */
export async function clearOldGuestPhotos(now = Date.now()): Promise<number> {
  const rows = await User.find({ provider: 'guest', picture: { $regex: '^/api/user/avatar/' }, updatedAt: { $lt: new Date(now - GUEST_PHOTO_HOURS * 3600 * 1000) } })
    .select('_id provider picture updatedAt').limit(SWEEP_BATCH).lean<Array<{ _id: Id; provider: string; picture?: string | null; updatedAt: Date }>>();
  let cleared = 0;
  for (const u of rows) {
    if (!guestPhotoExpired(u, now)) continue;
    const key = ownAvatarKey(u.picture);
    if (key) await deleteObject(key).catch(() => undefined);
    await User.updateOne({ _id: u._id }, { $unset: { picture: 1 } }, { timestamps: false });
    cleared++;
  }
  if (cleared) logger.info('Retention: guest tile photos cleared', { cleared, hours: GUEST_PHOTO_HOURS });
  return cleared;
}

export function startRetentionSweeps(): void {
  const tick = () => void runTick('retention', async () => {
    const results = await Promise.allSettled([sweepInactiveGuests(), clearOldGuestPhotos(), sweepBackupCopies(), purgeOldRegistrants(), expireStaleCheckouts(), expireStaleTips(), expireStaleJoins(), expireStalePurchases(), sweepBillingGrace(), sweepMeetingRetention(), grantDueRewards(), purgeCancelledBookings(), sweepOrphanSegments(), sweepEmptyTakes(), sweepUnfinishedEmptyTakes()]);
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
  });
  setInterval(tick, SWEEP_EVERY_MS).unref();
  setTimeout(tick, 60_000).unref();
}
