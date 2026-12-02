import mongoose, { Document, Schema } from 'mongoose';

/**
 * A creator's Stripe connected account (Accounts v2, full Stripe Dashboard,
 * direct charges), used to sell webinar tickets and replays
 * (services/payments/). One per Cue account. Only Stripe's account id and the
 * last status Cue read are kept: identity, bank and tax details are entered
 * on Stripe's own onboarding pages and stay at Stripe.
 */
export type CardPaymentsStatus = 'active' | 'pending' | 'restricted' | 'rejected' | 'unsupported' | 'unknown';

export interface IPayoutAccount extends Document {
  userId: mongoose.Types.ObjectId;
  stripeAccountId: string;
  /** configuration.merchant.capabilities.card_payments.status as last read. */
  cardPayments: CardPaymentsStatus;
  /** Stripe still wants something from the creator (requirements with entries). */
  requirementsDue: boolean;
  checkedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PayoutAccountSchema = new Schema<IPayoutAccount>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  stripeAccountId: { type: String, required: true, unique: true },
  cardPayments: { type: String, enum: ['active', 'pending', 'restricted', 'rejected', 'unsupported', 'unknown'], default: 'unknown' },
  requirementsDue: { type: Boolean, default: true },
  checkedAt: { type: Date, required: true },
}, { timestamps: true });

export default mongoose.model<IPayoutAccount>('PayoutAccount', PayoutAccountSchema);
