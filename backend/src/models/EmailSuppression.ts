import mongoose, { Document, Schema } from 'mongoose';

/**
 * An address Cue must not mail (services/email/suppression.ts): a hard bounce
 * (the mailbox does not exist), a spam complaint, or added by hand. Written by
 * the provider's webhook (POST /api/email/events) and checked before every
 * send. One row per lowercased address; the latest event wins.
 * 'unsubscribed' (a one-click link with no account behind it, such as a
 * meeting follow-up to a guest) stops only the email kinds listed in `kinds`.
 */

export const SUPPRESSION_REASONS = ['hard_bounce', 'complaint', 'manual', 'unsubscribed'] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];

export interface IEmailSuppression extends Document {
  email: string;
  reason: SuppressionReason;
  /** Where it came from ("webhook:postmark", "manual"). */
  source: string;
  /** Provider's short description (bounce code), never the message body. */
  detail?: string;
  /** For 'unsubscribed': the email kinds this address turned off. */
  kinds?: string[];
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<IEmailSuppression>(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    reason: { type: String, enum: SUPPRESSION_REASONS, required: true },
    source: { type: String, required: true, maxlength: 60 },
    detail: { type: String, maxlength: 300 },
    kinds: { type: [String], default: undefined },
  },
  { timestamps: true },
);

schema.index({ email: 1 }, { unique: true });

export const EmailSuppression = mongoose.model<IEmailSuppression>('EmailSuppression', schema);
