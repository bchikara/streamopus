import mongoose, { Document, Schema } from 'mongoose';

/**
 * Public channels a workspace follows next to its own (social-demographics-
 * competitors; Metricool / vidIQ competitors). YouTube channels, Instagram
 * Business or Creator accounts (Business Discovery) and X accounts (users
 * lookup); up to 10 per platform per workspace (services/social/competitors/).
 * Instagram ids are stored `ig:<id>` and X ids `x:<id>` so they never collide
 * with each other or a YouTube id. Only public numbers are kept (subscribers
 * or followers when shown, uploads or posts, YouTube's total views, average
 * views or engagement of the latest uploads), read once a day into
 * ChannelStat, also for the workspace's own connected channels (`own`).
 * Deleted with the workspace; the person who added one is forgotten (not the
 * row) when their account goes.
 */

export const COMPETITOR_PLATFORMS = ['youtube', 'instagram', 'x'] as const;
export type CompetitorPlatform = typeof COMPETITOR_PLATFORMS[number];

export interface ICompetitor extends Document {
  workspaceId: mongoose.Types.ObjectId;
  platform: CompetitorPlatform;
  /** YouTube's channel id (UC + 22), `ig:<Instagram user id>` or `x:<X user id>`. */
  channelId: string;
  title: string;
  handle?: string;
  addedBy?: mongoose.Types.ObjectId;
  lastReadAt?: Date;
  nextReadAt: Date;
  /** Plain words on why the last daily read did not happen. */
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const CompetitorSchema = new Schema<ICompetitor>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  platform: { type: String, enum: COMPETITOR_PLATFORMS, default: 'youtube' },
  channelId: { type: String, required: true, maxlength: 40 },
  title: { type: String, default: '', maxlength: 200 },
  handle: { type: String, maxlength: 100 },
  addedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  lastReadAt: { type: Date },
  nextReadAt: { type: Date, required: true },
  error: { type: String },
}, { timestamps: true });

CompetitorSchema.index({ workspaceId: 1, channelId: 1 }, { unique: true });
CompetitorSchema.index({ nextReadAt: 1 });

export const Competitor = mongoose.model<ICompetitor>('Competitor', CompetitorSchema);

/** One day's public numbers of a channel, as seen by one workspace. */
export interface IChannelStat extends Document {
  workspaceId: mongoose.Types.ObjectId;
  channelId: string;
  /** The workspace's own connected channel. */
  own: boolean;
  day: string;
  /** Absent when the channel hides its subscriber count. */
  subscribers?: number;
  videos: number;
  views: number;
  /** Average views of the latest uploads (up to 10), when it has any. */
  avgViews?: number;
  /** Instagram: average likes plus comments of the latest posts (up to 10). */
  avgEngagement?: number;
  /** How many of those uploads came out in the last 30 days. */
  recentUploads: number;
  takenAt: Date;
  expiresAt: Date;
}

const ChannelStatSchema = new Schema<IChannelStat>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  channelId: { type: String, required: true },
  own: { type: Boolean, default: false },
  day: { type: String, required: true },
  subscribers: { type: Number },
  videos: { type: Number, default: 0 },
  views: { type: Number, default: 0 },
  avgViews: { type: Number },
  avgEngagement: { type: Number },
  recentUploads: { type: Number, default: 0 },
  takenAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
});

ChannelStatSchema.index({ workspaceId: 1, channelId: 1, day: 1 }, { unique: true });
ChannelStatSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ChannelStat = mongoose.model<IChannelStat>('ChannelStat', ChannelStatSchema);
