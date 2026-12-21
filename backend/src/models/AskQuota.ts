import mongoose, { Schema } from 'mongoose';

/**
 * How many distinct studio addresses one account has asked to join at on one
 * UTC day (services/askToJoin.ts). One row per person and day; `n` only goes
 * up through a conditional $inc below the cap, so asks racing each other can
 * never pass it. Gone two days after the day starts.
 */
export interface IAskQuota {
  userId: mongoose.Types.ObjectId;
  /** UTC day, YYYY-MM-DD. */
  day: string;
  n: number;
  at: Date;
}

const AskQuotaSchema = new Schema<IAskQuota>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  day: { type: String, required: true },
  n: { type: Number, required: true, default: 0 },
  at: { type: Date, required: true },
});

AskQuotaSchema.index({ userId: 1, day: 1 }, { unique: true });
AskQuotaSchema.index({ at: 1 }, { expireAfterSeconds: 2 * 24 * 60 * 60 });

export const AskQuota = mongoose.model<IAskQuota>('AskQuota', AskQuotaSchema);
