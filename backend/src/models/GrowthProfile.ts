import mongoose, { Document, Schema } from 'mongoose';

/**
 * One account's growth-loop data (gap-growth-loops): its referral code, the
 * "Made with Cue" badge choice, how many browsers arrived through its link,
 * and, for a guest account, the address it was invited at (only to pre-fill
 * its own sign-up form). Card keys are HMACs of Stripe card fingerprints the
 * account paid with, used only to refuse a referral paid by the same card.
 * Deleted with the account (services/growth/privacy.ts).
 */
export interface IGrowthProfile extends Document {
  userId: mongoose.Types.ObjectId;
  code?: string;
  badgeOff: boolean;
  visits: number;
  contactEmail?: string;
  cards: string[];
  bonusMinutes: number;
  createdAt: Date;
  updatedAt: Date;
}

const GrowthProfileSchema = new Schema<IGrowthProfile>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  code: { type: String, unique: true, sparse: true },
  badgeOff: { type: Boolean, default: false },
  visits: { type: Number, default: 0 },
  contactEmail: { type: String, lowercase: true, trim: true, maxlength: 254 },
  cards: { type: [String], default: [] },
  bonusMinutes: { type: Number, default: 0 },
}, { timestamps: true });

GrowthProfileSchema.index({ cards: 1 });

export default mongoose.model<IGrowthProfile>('GrowthProfile', GrowthProfileSchema);
