import mongoose from 'mongoose';
import { GuestBooking } from '../../models/GuestBooking';
import { ReleaseSignature } from '../../models/ReleaseSignature';
import { signatureVerified, unsignedMessage } from '../../utils/guestBookingRules';

/**
 * A take started: booked guests on stage who have not signed the release the
 * booking asked for. A warning for the person who pressed Record, never a
 * block (the guest already agreed to be recorded through recording consent;
 * the release is the host's own paperwork). A booked guest is recognised by
 * the studio identity they entered with through their booking link; when one
 * cannot be told apart (they entered by the plain join link), any other guest
 * on stage counts as them, so the host is warned rather than not.
 */

export async function unsignedOnStage(sessionId: string, hostId: string, stage: string[]): Promise<{ names: string[]; message: string } | null> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return null;
  const guestsOnStage = stage.filter((id) => id !== hostId);
  if (!guestsOnStage.length) return null;
  const bookings = await GuestBooking.find({ sessionId: new mongoose.Types.ObjectId(sessionId), status: 'booked', releaseFormId: { $ne: null } })
    .select('guest.name guestUserIds signatureConfirmedAt').lean<Array<{ _id: mongoose.Types.ObjectId; guest: { name: string }; guestUserIds?: mongoose.Types.ObjectId[]; signatureConfirmedAt?: Date | null }>>();
  if (!bookings.length) return null;
  const verifiedAt = new Map(bookings.map((b) => [String(b._id), b.signatureConfirmedAt]));
  // A booking-form signature whose email was never verified does not count (security review 2026-12-11).
  const sigs = await ReleaseSignature.find({ bookingId: { $in: bookings.map((b) => b._id) } }).select('bookingId via').lean<Array<{ bookingId: mongoose.Types.ObjectId; via: string }>>();
  const signed = new Set(sigs.filter((s) => signatureVerified(s.via, verifiedAt.get(String(s.bookingId)))).map((s) => String(s.bookingId)));
  const known = new Set(bookings.flatMap((b) => (b.guestUserIds ?? []).map(String)));
  const unknownOnStage = guestsOnStage.some((id) => !known.has(id));
  const names = bookings
    .filter((b) => !signed.has(String(b._id)))
    .filter((b) => {
      const ids = (b.guestUserIds ?? []).map(String);
      return ids.length ? ids.some((id) => guestsOnStage.includes(id)) : unknownOnStage;
    })
    .map((b) => b.guest.name);
  return names.length ? { names, message: unsignedMessage(names) } : null;
}
