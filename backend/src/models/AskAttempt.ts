import mongoose, { Schema } from 'mongoose';

/**
 * One person's ask to join at one studio address (services/askToJoin.ts),
 * kept whether or not the address is a real, open session, so the asker's
 * page answers the same either way ("waiting" for 10 minutes, then
 * "expired"). `ref` is the address as typed, lower-cased. `at` is when the
 * current ask started (a new one after it expired restarts it); `firstAt`
 * starts the day the row counts toward the per-account cap on distinct
 * addresses, and the row goes 24 hours after it.
 */
export interface IAskAttempt {
  userId: mongoose.Types.ObjectId;
  ref: string;
  at: Date;
  firstAt: Date;
}

const AskAttemptSchema = new Schema<IAskAttempt>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  ref: { type: String, required: true, maxlength: 120 },
  at: { type: Date, required: true },
  firstAt: { type: Date, required: true },
});

AskAttemptSchema.index({ userId: 1, ref: 1 }, { unique: true });
AskAttemptSchema.index({ userId: 1, firstAt: 1 });
AskAttemptSchema.index({ firstAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

export const AskAttempt = mongoose.model<IAskAttempt>('AskAttempt', AskAttemptSchema);
