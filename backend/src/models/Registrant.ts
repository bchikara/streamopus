import mongoose, { Document, Schema } from 'mongoose';
import type { FieldAnswer } from '../utils/webinarRules';
import type { PaymentStatus } from '../utils/payments/ticketRules';

/**
 * One person registered for a webinar. Their watch link is never stored: only
 * its SHA-256 and the nonce it is derived from (utils/watchToken.ts). Kept as
 * docs/legal/DATA_RETENTION.md says: deleted N days after the show unless the
 * host exported the list, and with the show or the host's account.
 */
export interface IRegistrant extends Document {
  webinarId: mongoose.Types.ObjectId;
  sessionId: mongoose.Types.ObjectId;
  /** The host (owner of the session), so account deletion and export find these rows. */
  userId: mongoose.Types.ObjectId;
  email: string;
  name: string;
  answers: FieldAnswer[];
  consentAt: Date;
  consentText: string;
  /** The visitor's own time zone (from their browser), so emails show their local time. */
  timezone?: string;
  nonce: string;
  tokenHash: string;
  /** While WATCH_TOKEN_SECRET replaces JWT_SECRET: the hash of the link signed with the new secret (services/watchTokenMigration.ts). */
  tokenHashAlt?: string;
  unsubscribedAt?: Date;
  lastWatchedAt?: Date;
  /**
   * Watch time for attendance certificates, kept to the minimum: seconds
   * watched live and on the replay, and the last credited beat
   * (services/certificateService.ts recordBeat). Also the first and last
   * credited live and replay beat, which the host's attendee analytics show
   * as join and leave times. Deleted with the registrant.
   */
  watch?: { liveSec: number; replaySec: number; beatAt?: Date | null; liveFirstAt?: Date; liveLastAt?: Date; replayFirstAt?: Date; replayLastAt?: Date };
  /**
   * The view-only audience (utils/audienceRules.ts): muted from chat by the
   * host, hand raised, invited to the stage and when that invite was used.
   * `hands` counts raised hands for the host's attendee analytics.
   * Deleted with the registrant.
   */
  audience?: { mutedAt?: Date | null; handAt?: Date | null; invitedAt?: Date | null; joinedAt?: Date | null; hands?: number };
  /**
   * A paid registration (utils/payments/ticketRules.ts). Absent = free. Stripe
   * ids, amounts and the state only; card and billing details stay at Stripe.
   * The watch link works only while `status` is 'paid'.
   */
  payment?: {
    status: PaymentStatus;
    mode: 'live' | 'replay';
    /** The host's connected account the money went to. Events from any other account are ignored. */
    accountId: string;
    checkoutSessionId: string;
    /** Earlier checkouts of this row (replaced ones), so a late event about one is recognised and its money returned. */
    priorCheckoutIds?: string[];
    /** SHA-256 of a random key kept only in the paying browser: the landing page needs it to show the watch link. */
    browserKeyHash?: string;
    /** The open checkout's Stripe address: only ever given to the tab holding the key, or emailed to the registrant. */
    checkoutUrl?: string;
    /** Last "finish paying" email (at most one per 10 minutes). */
    resumeSentAt?: Date;
    expiresAt: Date;
    paymentIntentId?: string;
    amount: number;
    currency: string;
    fee: number;
    paidAt?: Date;
    endedAt?: Date;
  };
  /**
   * 'embed': a viewer of the session's public embed (services/embed/viewer.ts):
   * a chat name and a placeholder address only, never emailed, never in the
   * registrant list or certificates; their watch link works only while the
   * embed stays public.
   */
  source?: 'embed' | 'member';
  /** A member's registration for a members-only show (services/money/memberPortal.ts): the watch link opens only while that membership does. */
  memberId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const RegistrantSchema = new Schema<IRegistrant>({
  webinarId: { type: Schema.Types.ObjectId, ref: 'Webinar', required: true },
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 200 },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  answers: { type: [{ _id: false, fieldId: String, label: String, value: String }], default: [] },
  consentAt: { type: Date, required: true },
  consentText: { type: String, required: true },
  timezone: { type: String, maxlength: 64 },
  nonce: { type: String, required: true },
  tokenHash: { type: String, required: true, unique: true },
  tokenHashAlt: { type: String, unique: true, sparse: true },
  unsubscribedAt: { type: Date },
  source: { type: String, enum: ['embed', 'member'] },
  memberId: { type: Schema.Types.ObjectId, ref: 'Membership' },
  lastWatchedAt: { type: Date },
  watch: {
    liveSec: { type: Number, default: 0 },
    replaySec: { type: Number, default: 0 },
    beatAt: { type: Date, default: null },
    // No defaults: $min/$max on a missing field sets it, on null it would keep null.
    liveFirstAt: { type: Date },
    liveLastAt: { type: Date },
    replayFirstAt: { type: Date },
    replayLastAt: { type: Date },
  },
  audience: {
    mutedAt: { type: Date, default: null },
    handAt: { type: Date, default: null },
    invitedAt: { type: Date, default: null },
    joinedAt: { type: Date, default: null },
    hands: { type: Number, default: 0 },
  },
  payment: {
    type: new Schema({
      status: { type: String, enum: ['pending', 'paid', 'expired', 'failed', 'refunded', 'disputed'], required: true },
      mode: { type: String, enum: ['live', 'replay'], default: 'live' },
      accountId: { type: String, required: true },
      checkoutSessionId: { type: String, required: true },
      priorCheckoutIds: { type: [String], default: undefined },
      browserKeyHash: { type: String },
      checkoutUrl: { type: String },
      resumeSentAt: { type: Date },
      expiresAt: { type: Date, required: true },
      paymentIntentId: { type: String },
      amount: { type: Number, required: true },
      currency: { type: String, required: true },
      fee: { type: Number, required: true },
      paidAt: { type: Date },
      endedAt: { type: Date },
    }, { _id: false }),
    default: undefined,
  },
}, { timestamps: true });

RegistrantSchema.index({ webinarId: 1, email: 1 }, { unique: true });
RegistrantSchema.index({ webinarId: 1, createdAt: 1 });
RegistrantSchema.index({ webinarId: 1, memberId: 1 }, { unique: true, partialFilterExpression: { memberId: { $exists: true } } });
RegistrantSchema.index({ 'payment.checkoutSessionId': 1 }, { unique: true, sparse: true });
RegistrantSchema.index({ 'payment.paymentIntentId': 1 }, { sparse: true });
RegistrantSchema.index({ 'payment.priorCheckoutIds': 1 }, { sparse: true });
RegistrantSchema.index({ 'payment.status': 1, 'payment.expiresAt': 1 }, { sparse: true });

export default mongoose.model<IRegistrant>('Registrant', RegistrantSchema);
