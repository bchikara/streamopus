import mongoose, { Document, Schema } from 'mongoose';
import type { TipStatus } from '../utils/payments/tipRules';

/**
 * One buyer's purchase of a product (services/money/purchases.ts): a direct
 * charge on the creator's Stripe account with Cue's fee. The buyer needs no
 * Cue account: their own link (/buy/<key>) is the only way in; only the
 * key's SHA-256 is kept for lookup, and a sealed copy to email it again.
 * Access lasts while `status` is 'paid' (a refund or dispute ends it).
 * `downloads` counts signed links handed out, against `downloadCap`
 * (copied from the product when bought).
 */
export interface IPurchase extends Document {
  productId: mongoose.Types.ObjectId;
  /** The creator. */
  userId: mongoose.Types.ObjectId;
  email: string;
  accountId: string;
  checkoutSessionId: string;
  paymentIntentId?: string;
  status: TipStatus;
  amount: number;
  fee: number;
  currency: string;
  downloads: number;
  downloadCap: number;
  /** The show the product belongs to (revenue by show). */
  sessionId?: mongoose.Types.ObjectId | null;
  keyHash: string;
  keySealed: string;
  expiresAt: Date;
  paidAt?: Date;
  endedAt?: Date;
  /** The access email went out (once). */
  deliveredAt?: Date;
  /** Last "email me my links" (at most one per 10 minutes). */
  linkSentAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PurchaseSchema = new Schema<IPurchase>({
  productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 200 },
  accountId: { type: String, required: true },
  checkoutSessionId: { type: String, required: true, unique: true },
  paymentIntentId: { type: String },
  status: { type: String, enum: ['pending', 'paid', 'expired', 'failed', 'refunded', 'disputed'], required: true },
  amount: { type: Number, required: true },
  fee: { type: Number, required: true },
  currency: { type: String, required: true },
  downloads: { type: Number, default: 0 },
  downloadCap: { type: Number, required: true },
  sessionId: { type: Schema.Types.ObjectId, default: null },
  keyHash: { type: String, required: true, unique: true },
  keySealed: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true },
  paidAt: { type: Date },
  endedAt: { type: Date },
  deliveredAt: { type: Date },
  linkSentAt: { type: Date },
}, { timestamps: true });

PurchaseSchema.index({ userId: 1, status: 1, createdAt: -1 });
PurchaseSchema.index({ productId: 1, status: 1 });
PurchaseSchema.index({ paymentIntentId: 1 }, { sparse: true });
PurchaseSchema.index({ email: 1, userId: 1 });
PurchaseSchema.index({ status: 1, expiresAt: 1 });

export default mongoose.model<IPurchase>('Purchase', PurchaseSchema);
