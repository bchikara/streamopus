import mongoose, { Document, Schema } from 'mongoose';

/**
 * A show's listing on one signed-in destination, set before going live
 * (tracker stream-titles-schedule): title, description, privacy and
 * thumbnail, and the upcoming stream Cue made for it on the platform
 * (a YouTube broadcast or a Twitch schedule segment). Moving the booking
 * moves it, cancelling the booking removes it, going live uses it. Holds
 * ids and words only; tokens stay on the SocialAccount.
 */

export type ListingState = 'scheduled' | 'used' | 'cancelled' | 'failed';

export interface IScheduledStream extends Document {
  sessionId: mongoose.Types.ObjectId;
  /** Who set it (the session's host). */
  userId: mongoose.Types.ObjectId;
  setupId: mongoose.Types.ObjectId;
  destinationId: mongoose.Types.ObjectId;
  accountId: mongoose.Types.ObjectId;
  platform: 'youtube' | 'twitch';
  title: string;
  description: string;
  privacy: 'public' | 'unlisted' | 'private';
  madeForKids: boolean;
  /** JPEG or PNG, at most 2 MB, sent to YouTube; never listed. */
  thumbnail?: Buffer;
  thumbnailType?: 'image/jpeg' | 'image/png';
  /** The thumbnail on YouTube matches the one stored here. */
  thumbnailSent?: boolean;
  /** Start and length on the platform as last sent. */
  startAt: Date;
  minutes: number;
  state: ListingState;
  /** YouTube broadcast id or Twitch segment id. */
  remoteId?: string;
  watchUrl?: string;
  /** Plain words for the last thing the platform refused. */
  error?: string;
  /** A note that did not stop it (thumbnail refused, Twitch fields it has no place for). */
  note?: string;
  purgeAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ScheduledStreamSchema = new Schema<IScheduledStream>({
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  setupId: { type: Schema.Types.ObjectId, ref: 'Setup', required: true },
  destinationId: { type: Schema.Types.ObjectId, required: true },
  accountId: { type: Schema.Types.ObjectId, ref: 'SocialAccount', required: true, index: true },
  platform: { type: String, enum: ['youtube', 'twitch'], required: true },
  title: { type: String, default: '', maxlength: 140 },
  description: { type: String, default: '', maxlength: 5000 },
  privacy: { type: String, enum: ['public', 'unlisted', 'private'], default: 'public' },
  madeForKids: { type: Boolean, default: false },
  thumbnail: { type: Buffer, select: false },
  thumbnailType: { type: String, enum: ['image/jpeg', 'image/png'] },
  thumbnailSent: { type: Boolean, default: false },
  startAt: { type: Date, required: true },
  minutes: { type: Number, default: 60 },
  state: { type: String, enum: ['scheduled', 'used', 'cancelled', 'failed'], default: 'scheduled' },
  remoteId: { type: String },
  watchUrl: { type: String },
  error: { type: String },
  note: { type: String },
  purgeAt: { type: Date },
}, { timestamps: true });

ScheduledStreamSchema.index({ sessionId: 1, destinationId: 1 }, { unique: true });
ScheduledStreamSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const ScheduledStream = mongoose.model<IScheduledStream>('ScheduledStream', ScheduledStreamSchema);
