import mongoose, { Document, Schema } from 'mongoose';

/**
 * A creator's membership tier: a monthly price and the perks in their words.
 * A tier with members keeps its price (their subscriptions keep theirs);
 * archiving hides it from new members and keeps it for the ones it has.
 */
export interface IMemberTier extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  price: number;
  currency: string;
  perks: string;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const MemberTierSchema = new Schema<IMemberTier>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, maxlength: 60 },
  price: { type: Number, required: true },
  currency: { type: String, required: true },
  perks: { type: String, default: '', maxlength: 600 },
  archivedAt: { type: Date, default: null },
}, { timestamps: true });

export default mongoose.model<IMemberTier>('MemberTier', MemberTierSchema);
