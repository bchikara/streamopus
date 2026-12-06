import mongoose, { Schema, type Document } from 'mongoose';

/**
 * One scheduled email sent to one account (services/lifecycle/send.ts): the
 * lifecycle kinds (welcome, first show, first clips, invite a guest, usage,
 * weekly digest, win-back) and the billing reminders (renewal, trial ending).
 * The unique (userId, kind, key) index is the claim: a second pass, a second
 * server or a retry cannot send the same email twice. `key` is "once", a
 * month (usage), an ISO week (digest) or the period end being reminded about.
 * Ids, kind and dates only. Deleted with the account; rows go by themselves
 * after 400 days (docs/legal/DATA_RETENTION.md).
 */

export const LIFECYCLE_SEND_TTL_DAYS = 400;

export interface ILifecycleSend extends Document {
  userId: mongoose.Types.ObjectId;
  kind: string;
  key: string;
  sentAt: Date;
  purgeAt: Date;
}

const LifecycleSendSchema = new Schema<ILifecycleSend>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, required: true, maxlength: 40 },
  key: { type: String, required: true, maxlength: 60 },
  sentAt: { type: Date, required: true },
  purgeAt: { type: Date, required: true },
});

LifecycleSendSchema.index({ userId: 1, kind: 1, key: 1 }, { unique: true });
LifecycleSendSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const LifecycleSend = mongoose.model<ILifecycleSend>('LifecycleSend', LifecycleSendSchema);
