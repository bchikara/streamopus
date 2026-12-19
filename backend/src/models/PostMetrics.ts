import mongoose, { Schema } from 'mongoose';

/**
 * Results of posts Cue published (services/social/metrics/).
 *
 * PostMetricSnapshot: one row per post per UTC day, the platform's lifetime
 * totals as last read that day (a later read the same day overwrites it).
 * Only the metrics the platform gave are present; a missing key means "not
 * given", never zero. Gains over a range and the daily trend are worked out
 * from consecutive rows (metrics/snapshotMath.ts).
 *
 * ClipOutcome: one row per post of a clip, the clip's moment score at
 * posting next to what the post actually did (latest totals, and the totals
 * a week and a month after it went out), for judging and later tuning the
 * Clipper's scoring. The scoring code reads this collection.
 *
 * Both are deleted with the post, its maker's account and its workspace, and
 * expire with the post (`expiresAt` = the post's purge time).
 */

/**
 * views: plays as the platform counts them; impressions: times shown in a
 * feed (LinkedIn, X); reach: accounts that saw it, per post; saves:
 * Instagram saves and X bookmarks; clicks: link and profile clicks
 * (LinkedIn Company Pages, X while the post is under 30 days old).
 */
export type MetricValues = Partial<Record<'views' | 'watchMinutes' | 'avgViewSec' | 'likes' | 'comments' | 'shares' | 'subscribersGained' | 'impressions' | 'reach' | 'saves' | 'clicks', number>>;

export interface IPostMetricSnapshot {
  _id: mongoose.Types.ObjectId;
  postId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  /** Who made the post (the data download and account deletion go by this). */
  userId: mongoose.Types.ObjectId;
  accountId: mongoose.Types.ObjectId;
  platform: string;
  recordingId?: mongoose.Types.ObjectId;
  /** UTC day, YYYY-MM-DD. */
  day: string;
  takenAt: Date;
  values: MetricValues;
  expiresAt: Date;
}

const SnapshotSchema = new Schema<IPostMetricSnapshot>({
  postId: { type: Schema.Types.ObjectId, ref: 'SocialPost', required: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  accountId: { type: Schema.Types.ObjectId, ref: 'SocialAccount', required: true },
  platform: { type: String, required: true },
  recordingId: { type: Schema.Types.ObjectId, ref: 'Recording' },
  day: { type: String, required: true },
  takenAt: { type: Date, required: true },
  values: { type: Schema.Types.Mixed, default: {} },
  expiresAt: { type: Date, required: true },
});
SnapshotSchema.index({ postId: 1, day: 1 }, { unique: true });
SnapshotSchema.index({ workspaceId: 1, day: 1 });
SnapshotSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const PostMetricSnapshot = mongoose.model<IPostMetricSnapshot>('PostMetricSnapshot', SnapshotSchema);

export interface IClipOutcome {
  /** The post's id: one outcome per post of a clip. */
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  clipId: mongoose.Types.ObjectId;
  recordingId?: mongoose.Types.ObjectId;
  platform: string;
  /** The clip's moment score (0-100) when it was posted. */
  predictedScore: number;
  /** The detector's inputs at the time it was read (Clip.signals), for tuning. */
  signals?: Record<string, unknown>;
  publishedAt: Date;
  latest: MetricValues;
  latestAt: Date;
  /** Totals at the first reading 7 or more days after it went out. */
  at7d?: MetricValues;
  at7dDay?: string;
  /** Totals at the first reading 30 or more days after it went out. */
  at30d?: MetricValues;
  at30dDay?: string;
  expiresAt: Date;
}

const OutcomeSchema = new Schema<IClipOutcome>({
  _id: { type: Schema.Types.ObjectId, required: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  clipId: { type: Schema.Types.ObjectId, ref: 'Clip', required: true, index: true },
  recordingId: { type: Schema.Types.ObjectId, ref: 'Recording' },
  platform: { type: String, required: true },
  predictedScore: { type: Number, required: true },
  signals: { type: Schema.Types.Mixed },
  publishedAt: { type: Date, required: true },
  latest: { type: Schema.Types.Mixed, default: {} },
  latestAt: { type: Date, required: true },
  at7d: { type: Schema.Types.Mixed },
  at7dDay: { type: String },
  at30d: { type: Schema.Types.Mixed },
  at30dDay: { type: String },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });
OutcomeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ClipOutcome = mongoose.model<IClipOutcome>('ClipOutcome', OutcomeSchema);
