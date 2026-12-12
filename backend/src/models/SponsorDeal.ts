import mongoose, { Document, Schema } from 'mongoose';

/**
 * One brand deal of a creator (services/money/sponsors.ts): the brand, what
 * was promised (deliverables in the creator's words), when it is due, the
 * fee and whether it was paid, and the sponsor's link. `sessionIds` are the
 * shows the deal covers: posts made from those shows carry the paid
 * partnership line and the link (services/social/sponsorship.ts).
 * Bookkeeping only: Cue takes no part in the money.
 */
export interface ISponsorDeal extends Document {
  userId: mongoose.Types.ObjectId;
  brand: string;
  deliverables: string;
  dueAt?: Date | null;
  amount: number;
  currency: string;
  paid: boolean;
  paidAt?: Date | null;
  link: string;
  sessionIds: mongoose.Types.ObjectId[];
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const SponsorDealSchema = new Schema<ISponsorDeal>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  brand: { type: String, required: true, maxlength: 80 },
  deliverables: { type: String, default: '', maxlength: 1000 },
  dueAt: { type: Date, default: null },
  amount: { type: Number, default: 0 },
  currency: { type: String, default: 'usd' },
  paid: { type: Boolean, default: false },
  paidAt: { type: Date, default: null },
  link: { type: String, default: '', maxlength: 500 },
  sessionIds: { type: [Schema.Types.ObjectId], default: [] },
  archivedAt: { type: Date, default: null },
}, { timestamps: true });

SponsorDealSchema.index({ userId: 1, archivedAt: 1, dueAt: 1 });
SponsorDealSchema.index({ sessionIds: 1 });

export default mongoose.model<ISponsorDeal>('SponsorDeal', SponsorDealSchema);
