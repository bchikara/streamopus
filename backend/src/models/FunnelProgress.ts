import mongoose, { Document, Schema } from 'mongoose';

/**
 * One account's trial funnel (tracker grow-funnel-analytics, docs/ANALYTICS.md
 * "Trial funnel"): when it first reached each step, written once by the
 * analytics track() helper (services/analytics/funnel.ts). Only dates, the
 * sign-up method and source word, and the first paid plan: no name, email,
 * title or any content. Accounts that turn off "Share product usage" and
 * guests are never written; the row goes with the account
 * (services/growth/privacy.ts) and when the person opts out.
 */
export const FUNNEL_FIELDS = ['verifiedAt', 'contentAt', 'clipAt', 'postAt', 'inviteAt', 'agentAt', 'day7At', 'paidAt', 'readOnlyAt'] as const;
export type FunnelField = (typeof FUNNEL_FIELDS)[number];

export interface IFunnelProgress extends Document {
  userId: mongoose.Types.ObjectId;
  signedUpAt: Date;
  method: string;
  via: string;
  paidPlan?: string;
  verifiedAt?: Date; contentAt?: Date; clipAt?: Date; postAt?: Date; inviteAt?: Date;
  agentAt?: Date; day7At?: Date; paidAt?: Date; readOnlyAt?: Date;
}

const FunnelProgressSchema = new Schema<IFunnelProgress>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  signedUpAt: { type: Date, required: true, index: true },
  method: { type: String, default: 'email' },
  via: { type: String, default: 'direct' },
  paidPlan: String,
  verifiedAt: Date, contentAt: Date, clipAt: Date, postAt: Date, inviteAt: Date,
  agentAt: Date, day7At: Date, paidAt: Date, readOnlyAt: Date,
});

export const FunnelProgress = mongoose.model<IFunnelProgress>('FunnelProgress', FunnelProgressSchema);
