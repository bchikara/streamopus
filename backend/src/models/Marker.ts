import mongoose, { Document, Schema } from 'mongoose';

/**
 * A moment flagged during a take (Riverside's "Mark clip", OBS chapter
 * markers): the host or a producer presses a key while recording and the
 * time is kept, measured from the take's start on the server clock. Keyed by
 * the take id (Recording.tempRecordingId), because the Recording itself only
 * exists once the take is assembled. Read by the Library, and later by
 * Clipper and chapters as hints for where the good parts are.
 */
export interface IMarker extends Document {
  sessionId: mongoose.Types.ObjectId;
  takeId: string;
  /** Milliseconds from the start of the take. */
  atMs: number;
  userId: mongoose.Types.ObjectId;
  label?: string;
  /** A highlighted live transcript line (services/liveTranscript/highlight.ts); absent for a mark made with K. */
  lineId?: string;
  createdAt: Date;
}

const MarkerSchema = new Schema<IMarker>(
  {
    sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
    takeId: { type: String, required: true, index: true },
    atMs: { type: Number, required: true, min: 0 },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    label: { type: String, maxlength: 120 },
    lineId: { type: String, maxlength: 24 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// One highlight per transcript line, even when two crew members press it at once.
MarkerSchema.index({ sessionId: 1, lineId: 1 }, { unique: true, partialFilterExpression: { lineId: { $exists: true } } });

export default mongoose.model<IMarker>('Marker', MarkerSchema);
