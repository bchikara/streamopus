import mongoose, { Document, Schema } from 'mongoose';

/**
 * AI avatar minutes per person and calendar month (UTC), the plan meter
 * (services/aiAvatar/usage.ts). `reserved` = minutes held by videos on their
 * way (taken atomically before a video is accepted, so concurrent requests
 * cannot all pass the plan check); `used` = minutes of finished videos at
 * their real length. A failed video gives its reservation back.
 */
export interface IAvatarUsage extends Document {
  userId: mongoose.Types.ObjectId;
  /** "2026-12" */
  month: string;
  reserved: number;
  used: number;
  updatedAt: Date;
}

const AvatarUsageSchema = new Schema<IAvatarUsage>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    month: { type: String, required: true },
    reserved: { type: Number, required: true, default: 0 },
    used: { type: Number, required: true, default: 0 },
  },
  { timestamps: true, collection: 'avatarusages' },
);
AvatarUsageSchema.index({ userId: 1, month: 1 }, { unique: true });

export const AvatarUsage = mongoose.model<IAvatarUsage>('AvatarUsage', AvatarUsageSchema);
export default AvatarUsage;
