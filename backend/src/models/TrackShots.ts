import mongoose, { Document, Schema } from 'mongoose';

/**
 * What a video track's picture does, read once (services/trackShots.ts):
 * where its shots change (`cuts`, seconds of the file) and how much the
 * picture moves, ACTIVITY_PER_SEC bytes a second, deflated (utils/shotDetect.ts).
 * Kept beside the track, not in it, like TrackPeaks: a two-hour file has
 * 28 800 activity bytes, and the row is also the lock that keeps two
 * requests (or servers) from reading the same file at once.
 */

export type TrackShotsStatus = 'preparing' | 'ready' | 'none' | 'error';

export interface ITrackShots extends Document {
  trackId: mongoose.Types.ObjectId;
  /** So deleting a recording removes this (services/recordingPurge.ts). */
  recordingId: mongoose.Types.ObjectId;
  /** The file that was read: a replaced file is read again. */
  s3Key: string;
  status: TrackShotsStatus;
  /** Frames a second the file was read at. */
  fps: number;
  frames: number;
  cuts: number[];
  /** Activity bytes per second in `activity`. */
  per: number;
  activity?: Buffer;
  beatAt: Date;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const TrackShotsSchema = new Schema<ITrackShots>(
  {
    trackId: { type: Schema.Types.ObjectId, ref: 'Track', required: true, unique: true },
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true, index: true },
    s3Key: { type: String, required: true },
    status: { type: String, enum: ['preparing', 'ready', 'none', 'error'], required: true },
    fps: { type: Number, default: 0 },
    frames: { type: Number, default: 0 },
    cuts: { type: [Number], default: [] },
    per: { type: Number, default: 4 },
    activity: { type: Buffer },
    beatAt: { type: Date, required: true },
    error: { type: String },
  },
  { timestamps: true, collection: 'trackshots' },
);

export const TrackShots = mongoose.model<ITrackShots>('TrackShots', TrackShotsSchema);
export default TrackShots;
