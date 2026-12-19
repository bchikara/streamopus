import mongoose, { Document, Schema } from 'mongoose';

/**
 * A track's detailed waveform for the video editor's zoomable timeline: one
 * loudest-sample value per 10 ms, one byte each (0..255), deflated. It lives
 * here and not in the Track document because a two-hour track has 720 000 of
 * them. One document per track; it also is the lock that keeps two requests
 * (or two servers) from computing the same track at once (services/trackPeaks.ts).
 */

export type TrackPeaksStatus =
  | 'preparing' // being computed; `beatAt` shows the worker is alive
  | 'ready'
  | 'none'      // the file has no sound
  | 'error';    // computing failed; tried again after a pause

export interface ITrackPeaks extends Document {
  trackId: mongoose.Types.ObjectId;
  /** So deleting a recording removes its waveforms (services/recordingPurge.ts). */
  recordingId: mongoose.Types.ObjectId;
  /** The file the peaks were read from: a track whose file is replaced is computed again. */
  s3Key: string;
  status: TrackPeaksStatus;
  /** Peaks per second in `data`. */
  per: number;
  count: number;
  /** Seconds of sound that were read. */
  duration: number;
  /** `count` bytes, deflated. */
  data?: Buffer;
  beatAt: Date;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const TrackPeaksSchema = new Schema<ITrackPeaks>(
  {
    trackId: { type: Schema.Types.ObjectId, ref: 'Track', required: true, unique: true },
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true, index: true },
    s3Key: { type: String, required: true },
    status: { type: String, enum: ['preparing', 'ready', 'none', 'error'], required: true },
    per: { type: Number, default: 100 },
    count: { type: Number, default: 0 },
    duration: { type: Number, default: 0 },
    data: { type: Buffer },
    beatAt: { type: Date, required: true },
    error: { type: String },
  },
  { timestamps: true, collection: 'trackpeaks' },
);

export const TrackPeaks = mongoose.model<ITrackPeaks>('TrackPeaks', TrackPeaksSchema);
export default TrackPeaks;
