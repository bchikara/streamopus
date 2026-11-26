import mongoose, { Document, Schema } from 'mongoose';
import { AV_KINDS, type AvEvent } from '../utils/avEvents';

/**
 * The sound and picture moments of one take (services/avSignals), kept so
 * clip detection runs ffmpeg over a take's files once. `source` names the
 * files and the analysis engine: a new or replaced file, or a new engine,
 * makes the row stale and the next detection measures again.
 */

export interface ITakeAvSignals extends Document {
  recordingId: mongoose.Types.ObjectId;
  /** Engine version plus each analysed track's id and storage key, sorted. */
  source: string;
  events: AvEvent[];
  /** Tracks listened to and looked at. */
  audioTracks: number;
  videoTracks: number;
  /** Seconds of the take and how long the analysis took. */
  durationSec: number;
  ms: number;
  createdAt: Date;
  updatedAt: Date;
}

const EventSchema = new Schema<AvEvent>({
  kind: { type: String, enum: [...AV_KINDS], required: true },
  startSec: { type: Number, required: true },
  endSec: { type: Number, required: true },
  strength: { type: Number, required: true, min: 0, max: 1 },
  people: { type: Number },
}, { _id: false });

const TakeAvSignalsSchema = new Schema<ITakeAvSignals>({
  recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true, unique: true },
  source: { type: String, required: true },
  events: { type: [EventSchema], default: [] },
  audioTracks: { type: Number, default: 0 },
  videoTracks: { type: Number, default: 0 },
  durationSec: { type: Number, default: 0 },
  ms: { type: Number, default: 0 },
}, { timestamps: true });

export const TakeAvSignals = mongoose.models.TakeAvSignals
  || mongoose.model<ITakeAvSignals>('TakeAvSignals', TakeAvSignalsSchema);
