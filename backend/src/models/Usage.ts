import mongoose, { Document, Schema } from 'mongoose';

/** One account's metered use in one calendar month (UTC), e.g. period "2026-11". */
export interface IUsage extends Document {
  userId: mongoose.Types.ObjectId;
  period: string;
  aiSeconds: number;
  streamSeconds: number;
}

const UsageSchema = new Schema<IUsage>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  period: { type: String, required: true },
  aiSeconds: { type: Number, default: 0 },
  streamSeconds: { type: Number, default: 0 },
}, { timestamps: true });

UsageSchema.index({ userId: 1, period: 1 }, { unique: true });

export const Usage = mongoose.model<IUsage>('Usage', UsageSchema);

/** A live stream (one egress) billed to the session's host, closed when LiveKit says it ended. */
export interface IStreamRun extends Document {
  egressId: string;
  userId: mongoose.Types.ObjectId;
  sessionId: string;
  startedAt: Date;
  /** Last time LiveKit reported it running; the end when LiveKit forgets an egress. */
  lastSeenAt?: Date;
  endedAt?: Date;
}

const StreamRunSchema = new Schema<IStreamRun>({
  egressId: { type: String, required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  sessionId: { type: String, required: true },
  startedAt: { type: Date, required: true },
  lastSeenAt: { type: Date },
  endedAt: { type: Date },
}, { timestamps: true });

StreamRunSchema.index({ endedAt: 1 });

export const StreamRun = mongoose.model<IStreamRun>('StreamRun', StreamRunSchema);
