import mongoose, { Document, Schema } from 'mongoose';

/**
 * A notice the Cue team posts when something is wrong (status page at
 * /status, a line in support chat). At most one is active: posting a new one
 * resolves the last. Resolved notices stay 90 days as the status page's
 * history, then go by TTL on purgeAt. Holds the staff member's id, no
 * customer data.
 */

export const NOTICE_LEVELS = ['maintenance', 'degraded', 'outage'] as const;
export type NoticeLevel = (typeof NOTICE_LEVELS)[number];

export const NOTICE_HISTORY_SECONDS = 90 * 24 * 3600;

export interface IStatusNotice extends Document {
  level: NoticeLevel;
  body: string;
  createdBy: mongoose.Types.ObjectId;
  resolvedAt?: Date | null;
  /** Set when resolved; the TTL clock. Active notices have none and never expire. */
  purgeAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const noticeSchema = new Schema<IStatusNotice>(
  {
    level: { type: String, enum: NOTICE_LEVELS, required: true },
    body: { type: String, required: true, maxlength: 500 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    resolvedAt: { type: Date, default: null },
    purgeAt: { type: Date, default: null },
  },
  { timestamps: true },
);

noticeSchema.index({ resolvedAt: 1, createdAt: -1 });
noticeSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const StatusNotice = mongoose.model<IStatusNotice>('StatusNotice', noticeSchema);
