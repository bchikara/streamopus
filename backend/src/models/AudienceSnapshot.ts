import mongoose, { Document, Schema } from 'mongoose';

/**
 * Who watches a connected account (social-demographics-competitors): the
 * platform's own aggregate shares, read once a day. YouTube (Analytics API,
 * last 28 days): ageGroup + gender as viewer percentage, country and
 * deviceType by views. Instagram (follower_demographics, online_followers):
 * followers by age, gender, country, city, and the hours they are online.
 * Facebook Pages (page_follows_country / _city): followers by country and
 * city. Aggregates only: no viewer is ever named or counted on their own;
 * the platforms leave out groups too small to share and give nothing below
 * 100 followers (Meta), which the screen says in place.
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
  city: Share[];
  /** Share of the busiest hour (1 = busiest) per UTC hour "0".."23", when the platform gives it. */
  hours: Share[];
  /** Followers when the read was made (Meta), so the screen can say when an account is under the 100 needed. */
  followers?: number;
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
  city: { type: [ShareSchema], default: [] },
  hours: { type: [ShareSchema], default: [] },
  followers: { type: Number },
  views: { type: Number },
  error: { type: String },
  takenAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
});

AudienceSnapshotSchema.index({ accountId: 1, day: -1 }, { unique: true });
AudienceSnapshotSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AudienceSnapshot = mongoose.model<IAudienceSnapshot>('AudienceSnapshot', AudienceSnapshotSchema);
