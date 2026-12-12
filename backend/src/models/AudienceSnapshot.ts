import mongoose, { Document, Schema } from 'mongoose';

/**
 * Who watches a connected channel (social-demographics-competitors): the
 * platform's own aggregate shares, read once a day for the last 28 days
 * (YouTube Analytics API: ageGroup + gender as viewer percentage, country
 * and deviceType by views). Aggregates only: no viewer is ever named or
 * counted on their own; YouTube leaves out any group too small to share.
 * One row per account per UTC day; kept 400 days, deleted with the account
 * (disconnect, account deletion) or its workspace.
 */

export interface Share { key: string; share: number }

export interface IAudienceSnapshot extends Document {
  workspaceId: mongoose.Types.ObjectId;
  accountId: mongoose.Types.ObjectId;
  /** Who connected the account (the data download). */
  userId: mongoose.Types.ObjectId;
  platform: string;
  day: string;
  /** The window the platform was asked about, YYYY-MM-DD. */
  from: string;
  to: string;
  age: Share[];
  gender: Share[];
  country: Share[];
  device: Share[];
  /** Views in the window (the country report's total), when given. */
  views?: number;
  /** Plain words when the read failed; the screen keeps the last good row. */
  error?: string;
  takenAt: Date;
  expiresAt: Date;
}

const ShareSchema = new Schema<Share>({ key: { type: String, required: true }, share: { type: Number, required: true } }, { _id: false });

const AudienceSnapshotSchema = new Schema<IAudienceSnapshot>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  accountId: { type: Schema.Types.ObjectId, ref: 'SocialAccount', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  platform: { type: String, required: true },
  day: { type: String, required: true },
  from: { type: String, default: '' },
  to: { type: String, default: '' },
  age: { type: [ShareSchema], default: [] },
  gender: { type: [ShareSchema], default: [] },
  country: { type: [ShareSchema], default: [] },
  device: { type: [ShareSchema], default: [] },
  views: { type: Number },
  error: { type: String },
  takenAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
});

AudienceSnapshotSchema.index({ accountId: 1, day: -1 }, { unique: true });
AudienceSnapshotSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AudienceSnapshot = mongoose.model<IAudienceSnapshot>('AudienceSnapshot', AudienceSnapshotSchema);
