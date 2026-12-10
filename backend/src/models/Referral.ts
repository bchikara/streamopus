import mongoose, { Document, Schema } from 'mongoose';
import type { RefVia, ReferralStatus } from '../utils/growthRules';

/**
 * One account that signed up through someone's referral link, the badge or a
 * guest end screen (first touch, utils/growthRules.ts). Refused rows are kept
 * with their reason (self, same domain or mailbox, same card, refund) so the
 * owner can see abuse, but never count or earn. The reward is recorded once
 * granted. Deleted with either account (services/growth/privacy.ts).
 */
export interface IReferral extends Document {
  referrerId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  via: RefVia;
  status: ReferralStatus;
  reason?: string;
  convertedAt?: Date | null;
  cardKey?: string;
  reward?: { kind: string; amount: number; grantedAt: Date; ref?: string } | null;
  createdAt: Date;
  updatedAt: Date;
}

const ReferralSchema = new Schema<IReferral>({
  referrerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  via: { type: String, enum: ['link', 'badge', 'guest-end'], required: true },
  status: { type: String, enum: ['signed-up', 'converted', 'refused'], required: true },
  reason: { type: String, maxlength: 40 },
  convertedAt: { type: Date, default: null },
  cardKey: { type: String },
  reward: {
    type: new Schema({ kind: String, amount: Number, grantedAt: Date, ref: String }, { _id: false }),
    default: null,
  },
}, { timestamps: true });

ReferralSchema.index({ status: 1, convertedAt: 1 });

export default mongoose.model<IReferral>('Referral', ReferralSchema);
