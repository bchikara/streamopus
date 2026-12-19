import mongoose, { Document, Schema } from 'mongoose';

/** Billing event rows are kept this long, then removed by the database (docs/legal/DATA_RETENTION.md). */
export const BILLING_EVENT_TTL_DAYS = 400;

/**
 * One Stripe webhook event Cue received (services/billing/webhook.ts). The
 * unique `eventId` makes delivery idempotent: Stripe retries and sends some
 * events twice, and only the first claim applies. Only a short summary is
 * stored (type, account, subscription, status, plan), never card or address
 * details; invoices and payments live in Stripe.
 */
export interface IBillingEvent extends Document {
  eventId: string;
  type: string;
  /** 'processing' while being applied; a claim older than a few minutes can be taken again after a crash. */
  state: 'processing' | 'done' | 'ignored';
  claimedAt: Date;
  stripeCreated: Date;
  userId?: mongoose.Types.ObjectId;
  customerId?: string;
  subscriptionId?: string;
  summary?: string;
  purgeAt: Date;
}

const BillingEventSchema = new Schema<IBillingEvent>({
  eventId: { type: String, required: true, unique: true },
  type: { type: String, required: true },
  state: { type: String, enum: ['processing', 'done', 'ignored'], default: 'processing' },
  claimedAt: { type: Date, required: true },
  stripeCreated: { type: Date, required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User' },
  customerId: String,
  subscriptionId: String,
  summary: { type: String, maxlength: 300 },
  purgeAt: { type: Date, required: true },
}, { timestamps: true });

BillingEventSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
BillingEventSchema.index({ userId: 1, stripeCreated: -1 });

export const BillingEvent = mongoose.model<IBillingEvent>('BillingEvent', BillingEventSchema);
