import mongoose, { Document, Schema } from 'mongoose';
import type { Answer } from '../utils/guestBookingRules';

/**
 * One guest's booking on a show's booking page (services/guestBooking/). The
 * booked Session is the source of truth for the time; `startAt` is kept for
 * ordering and for the backstop index that refuses two live bookings of one
 * host at one start. The manage link is HMAC(secret, id.nonce) (tokens.ts):
 * only the nonce is stored, so the server can rebuild the link for reminders
 * and a new nonce ends every earlier link.
 */
export interface IGuestBooking extends Document {
  hostId: mongoose.Types.ObjectId;
  pageId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  sessionId: mongoose.Types.ObjectId;
  status: 'booked' | 'cancelled';
  startAt: Date;
  durationMin: number;
  guest: { name: string; email: string; bio: string; topics: string; timezone?: string; headshotKey?: string; headshotType?: string };
  answers: Answer[];
  nonce: string;
  /** The release asked for at booking (the page's form then), if any. */
  releaseFormId?: mongoose.Types.ObjectId | null;
  /** Studio identities this guest entered with through their booking link (green room), so a take can tell who is who. */
  guestUserIds: mongoose.Types.ObjectId[];
  /** Reminder emails sent, keyed by the start they were for, so a moved booking is reminded again. */
  reminded?: { dayFor?: Date; hourFor?: Date };
  cancelledAt?: Date;
  cancelledBy?: 'guest' | 'host';
  rescheduledCount: number;
  /**
   * The guest confirmed, on their emailed booking link, that the release signed on the public booking
   * form is theirs ("Yes, this is my signature", manage.ts confirmSignature). Never set by opening a link
   * (security review 2026-12-11). A booking-form signature counts for the host only from then.
   */
  signatureConfirmedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const GuestBookingSchema = new Schema<IGuestBooking>(
  {
    hostId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    pageId: { type: Schema.Types.ObjectId, ref: 'BookingPage', required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true },
    status: { type: String, enum: ['booked', 'cancelled'], default: 'booked' },
    startAt: { type: Date, required: true },
    durationMin: { type: Number, required: true },
    guest: {
      name: { type: String, required: true, maxlength: 80 },
      email: { type: String, required: true, maxlength: 200 },
      bio: { type: String, default: '', maxlength: 1000 },
      topics: { type: String, default: '', maxlength: 2000 },
      timezone: { type: String, maxlength: 64 },
      headshotKey: { type: String },
      headshotType: { type: String },
    },
    answers: { type: [{ _id: false, id: String, label: String, value: String }], default: [] },
    nonce: { type: String, required: true },
    releaseFormId: { type: Schema.Types.ObjectId, ref: 'ReleaseForm', default: null },
    guestUserIds: { type: [Schema.Types.ObjectId], default: [] },
    reminded: { dayFor: Date, hourFor: Date },
    cancelledAt: { type: Date },
    cancelledBy: { type: String, enum: ['guest', 'host'] },
    rescheduledCount: { type: Number, default: 0 },
    signatureConfirmedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

GuestBookingSchema.index({ hostId: 1, startAt: -1 });
GuestBookingSchema.index({ sessionId: 1 });
GuestBookingSchema.index({ status: 1, startAt: 1 });
// Backstop under the host lock: never two live bookings of one host at the same start.
GuestBookingSchema.index({ hostId: 1, startAt: 1 }, { unique: true, partialFilterExpression: { status: 'booked' }, name: 'one_live_booking_per_start' });

export const GuestBooking = mongoose.model<IGuestBooking>('GuestBooking', GuestBookingSchema);

/**
 * One short lease per host while a booking or reschedule checks the host's
 * calendar and writes (services/guestBooking/hostLock.ts): two guests can
 * never take one slot, nor overlapping ones. Expired leases are taken over.
 */
export interface IBookingLock extends Document { hostId: mongoose.Types.ObjectId; until: Date; holder: string }

const BookingLockSchema = new Schema<IBookingLock>({
  hostId: { type: Schema.Types.ObjectId, required: true },
  until: { type: Date, required: true },
  holder: { type: String, required: true },
});
BookingLockSchema.index({ hostId: 1 }, { unique: true });

export const BookingLock = mongoose.model<IBookingLock>('BookingLock', BookingLockSchema);
