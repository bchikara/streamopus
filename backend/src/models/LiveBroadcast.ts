import mongoose, { Document, Schema } from 'mongoose';

/**
 * A broadcast Cue made on a connected YouTube channel for one show
 * (services/social/liveConnect.ts), kept so ending the show can end it on
 * YouTube too. Holds ids, the title and the watch link; no tokens (those
 * stay on the SocialAccount). Removed 30 days after it ended.
 */

export interface ILiveBroadcast extends Document {
  sessionId: mongoose.Types.ObjectId;
  accountId: mongoose.Types.ObjectId;
  /** Who went live with it. */
  userId: mongoose.Types.ObjectId;
  platform: 'youtube';
  broadcastId: string;
  title: string;
  watchUrl: string;
  status: 'open' | 'ended';
  endedAt?: Date;
  /** Plain words when ending it on YouTube failed (YouTube's auto stop still ends it). */
  endError?: string;
  purgeAt?: Date;
  createdAt: Date;
}

const LiveBroadcastSchema = new Schema<ILiveBroadcast>({
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
  accountId: { type: Schema.Types.ObjectId, ref: 'SocialAccount', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  platform: { type: String, enum: ['youtube'], required: true },
  broadcastId: { type: String, required: true },
  title: { type: String, default: '' },
  watchUrl: { type: String, default: '' },
  status: { type: String, enum: ['open', 'ended'], default: 'open' },
  endedAt: { type: Date },
  endError: { type: String },
  purgeAt: { type: Date },
}, { timestamps: true });

LiveBroadcastSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const LiveBroadcast = mongoose.model<ILiveBroadcast>('LiveBroadcast', LiveBroadcastSchema);
