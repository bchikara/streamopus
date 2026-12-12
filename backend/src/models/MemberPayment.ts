import mongoose, { Document, Schema } from 'mongoose';

/**
 * One paid membership invoice (revenue reports, services/money/revenue.ts):
 * written once per Stripe invoice id from `invoice.paid` on the creator's
 * account. Amounts only. `fee` is Cue's application fee at the membership's
 * percent; `refunded` is set when Stripe reports the invoice's charge
 * refunded in full.
 */
export interface IMemberPayment extends Document {
  userId: mongoose.Types.ObjectId;
  membershipId: mongoose.Types.ObjectId;
  invoiceId: string;
  accountId: string;
  paymentIntentId?: string;
  amount: number;
  fee: number;
  currency: string;
  paidAt: Date;
  refundedAt?: Date | null;
  createdAt: Date;
}

const MemberPaymentSchema = new Schema<IMemberPayment>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  membershipId: { type: Schema.Types.ObjectId, ref: 'Membership', required: true },
  invoiceId: { type: String, required: true, unique: true },
  accountId: { type: String, required: true },
  paymentIntentId: { type: String },
  amount: { type: Number, required: true },
  fee: { type: Number, required: true },
  currency: { type: String, required: true },
  paidAt: { type: Date, required: true },
  refundedAt: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });

MemberPaymentSchema.index({ userId: 1, paidAt: -1 });
MemberPaymentSchema.index({ paymentIntentId: 1 }, { sparse: true });

export default mongoose.model<IMemberPayment>('MemberPayment', MemberPaymentSchema);
