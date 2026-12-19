import mongoose, { Document, Schema } from 'mongoose';
import type { TipStatus } from '../utils/payments/tipRules';

/**
 * One tip to a creator, paid on Stripe Checkout on the creator's own account
 * (a direct charge with Cue's fee). Stripe ids, amounts, the tipper's chosen
 * display name and message only: no card, no address. The message is stored
 * cleaned and masked (blocked words) once, when the tip is made.
 */
export interface ITip extends Document {
  /** The creator. */
  userId: mongoose.Types.ObjectId;
  accountId: string;
  checkoutSessionId: string;
  paymentIntentId?: string;
  status: TipStatus;
  amount: number;
  fee: number;
  currency: string;
  name: string;
  message: string;
  /** Where it was given: a watch page or embed (its session), or the creator page. */
  source: { kind: 'watch' | 'embed' | 'page'; sessionId?: mongoose.Types.ObjectId | null };
  expiresAt: Date;
  paidAt?: Date;
  endedAt?: Date;
  /** The studio alert went out (once). */
  alertedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const TipSchema = new Schema<ITip>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  accountId: { type: String, required: true },
  checkoutSessionId: { type: String, required: true, unique: true },
  paymentIntentId: { type: String },
  status: { type: String, enum: ['pending', 'paid', 'expired', 'failed', 'refunded', 'disputed'], required: true },
  amount: { type: Number, required: true },
  fee: { type: Number, required: true },
  currency: { type: String, required: true },
  name: { type: String, default: '', maxlength: 40 },
  message: { type: String, default: '', maxlength: 200 },
  source: {
    kind: { type: String, enum: ['watch', 'embed', 'page'], default: 'page' },
    sessionId: { type: Schema.Types.ObjectId, ref: 'Session', default: null },
  },
  expiresAt: { type: Date, required: true },
  paidAt: { type: Date },
  endedAt: { type: Date },
  alertedAt: { type: Date },
}, { timestamps: true });

TipSchema.index({ userId: 1, createdAt: -1 });
TipSchema.index({ paymentIntentId: 1 }, { sparse: true });
TipSchema.index({ status: 1, expiresAt: 1 });

export default mongoose.model<ITip>('Tip', TipSchema);
