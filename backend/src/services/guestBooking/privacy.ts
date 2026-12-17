import mongoose from 'mongoose';
import { BookingPage } from '../../models/BookingPage';
import { BookingLock, GuestBooking } from '../../models/GuestBooking';
import { ReleaseForm } from '../../models/ReleaseForm';
import { ReleaseSignature } from '../../models/ReleaseSignature';
import { deleteObject, listKeys } from '../r2Service';
import { headshotPrefix } from './headshot';
import { logger } from '../../utils/logger';

/**
 * Guest booking data and the account's lifecycle (docs/legal/DATA_RETENTION.md):
 * the host's export lists their pages, releases, bookings (no link nonce,
 * no storage key) and signatures; deleting the host's account deletes all of
 * it with the headshots; a cancelled booking goes, with its headshot and any
 * signature, CANCELLED_KEEP_DAYS after it was cancelled (no show happened).
 */

type Id = mongoose.Types.ObjectId;
export const CANCELLED_KEEP_DAYS = 90;

async function removeHeadshots(rows: Array<{ _id: Id }>): Promise<void> {
  for (const b of rows) {
    const keys = await listKeys(`${headshotPrefix}${String(b._id)}/`).catch(() => [] as Array<{ key: string }>);
    for (const k of keys) await deleteObject(k.key).catch(() => false);
  }
}

export async function forgetBookingsOf(uid: Id): Promise<void> {
  const rows = await GuestBooking.find({ hostId: uid }).select('_id').lean<Array<{ _id: Id }>>();
  await removeHeadshots(rows);
  await Promise.all([
    GuestBooking.deleteMany({ hostId: uid }), ReleaseSignature.deleteMany({ hostId: uid }), ReleaseForm.deleteMany({ userId: uid }),
    BookingPage.deleteMany({ userId: uid }), BookingLock.deleteMany({ hostId: uid }),
  ]);
}

export async function purgeCancelledBookings(now = Date.now()): Promise<number> {
  const rows = await GuestBooking.find({ status: 'cancelled', cancelledAt: { $lt: new Date(now - CANCELLED_KEEP_DAYS * 86_400_000) } }).select('_id').limit(500).lean<Array<{ _id: Id }>>();
  if (!rows.length) return 0;
  await removeHeadshots(rows);
  const ids = rows.map((r) => r._id);
  await ReleaseSignature.deleteMany({ bookingId: { $in: ids } });
  await GuestBooking.deleteMany({ _id: { $in: ids } });
  logger.info('Retention: cancelled guest bookings deleted', { deleted: ids.length, days: CANCELLED_KEEP_DAYS });
  return ids.length;
}

/** Rows for the account export (services/accountExportSections.ts). */
export const bookingExportQueries = (uid: Id) => ({
  bookingPages: BookingPage.find({ userId: uid }),
  guestReleases: ReleaseForm.find({ userId: uid }),
  guestBookings: GuestBooking.find({ hostId: uid }).select('-nonce -guest.headshotKey -guestUserIds'),
  guestReleaseSignatures: ReleaseSignature.find({ hostId: uid }).sort({ signedAt: 1 }),
});
