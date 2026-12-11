import mongoose, { Document, Schema } from 'mongoose';
import type { MemberStatus } from '../utils/payments/memberRules';

/**
 * One fan's membership of one creator's tier: a Stripe subscription on the
 * creator's account. The fan needs no Cue account: their member page
 * (/members/<key>) is opened by a random key whose SHA-256 is all that is
 * stored (`keyHash`); it is emailed to them and kept by the joining browser.
 * Stripe ids, status, the period end and the cancel flag; no card details.
 */
export interface IMembership extends Document {
  /** The creator. */
  userId: mongoose.Types.ObjectId;
  tierId: mongoose.Types.ObjectId;
  email: string;
  name: string;
  accountId: string;
  checkoutSessionId: string;
  customerId?: string;
  subscriptionId?: string;
  status: MemberStatus;
  amount: number;
  currency: string;
  /** Cue's share of each payment when the member joined (application_fee_percent); revenue reports read it. */
  feePercent?: number;
  currentPeriodEnd?: Date | null;
  cancelAtPeriodEnd: boolean;
  keyHash: string;
  /** The key sealed (utils/secretBox), only so Cue can email the member their own link again. Never returned. */
  keySealed: string;
  /** `created` of the last subscription event applied: older events are ignored. */
  stripeSeenAt?: number;
  expiresAt: Date;
  startedAt?: Date;
  endedAt?: Date;
  /** The "you're in" email went out (once). */
  welcomedAt?: Date;
  /** Last "email me my member link" (at most one per 10 minutes). */
  linkSentAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const MembershipSchema = new Schema<IMembership>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  tierId: { type: Schema.Types.ObjectId, ref: 'MemberTier', required: true },
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 200 },
  name: { type: String, default: '', maxlength: 60 },
  accountId: { type: String, required: true },
  checkoutSessionId: { type: String, required: true, unique: true },
  customerId: { type: String },
  subscriptionId: { type: String },
  status: { type: String, enum: ['pending', 'active', 'past_due', 'canceled', 'expired'], required: true },
  amount: { type: Number, required: true },
  currency: { type: String, required: true },
  feePercent: { type: Number },
  currentPeriodEnd: { type: Date, default: null },
  cancelAtPeriodEnd: { type: Boolean, default: false },
  keyHash: { type: String, required: true, unique: true },
  keySealed: { type: String, required: true, select: false },
  stripeSeenAt: { type: Number },
  expiresAt: { type: Date, required: true },
  startedAt: { type: Date },
  endedAt: { type: Date },
  welcomedAt: { type: Date },
  linkSentAt: { type: Date },
}, { timestamps: true });

MembershipSchema.index({ userId: 1, status: 1, createdAt: -1 });
MembershipSchema.index({ subscriptionId: 1 }, { unique: true, sparse: true });
MembershipSchema.index({ userId: 1, email: 1 });
MembershipSchema.index({ status: 1, currentPeriodEnd: 1 });

export default mongoose.model<IMembership>('Membership', MembershipSchema);
