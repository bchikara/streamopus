import mongoose, { Document, Schema } from 'mongoose';
import type { DestSummary, WorstMoment, StreamReportData } from '../utils/streamHealth/report';

/**
 * How one live stream of a session went (services/streamHealth/monitor.ts),
 * saved when it ends and shown on the session's Library page. One per run:
 * a session streamed twice has two. No addresses or stream keys are stored.
 */
export interface IStreamReport extends Document {
  sessionId: string;
  startedAt: Date;
  endedAt: Date;
  durationSec: number;
  destinations: DestSummary[];
  worst: WorstMoment[];
  output: StreamReportData['output'];
}

const StreamReportSchema = new Schema<IStreamReport>({
  sessionId: { type: String, required: true, index: true },
  startedAt: { type: Date, required: true },
  endedAt: { type: Date, required: true },
  durationSec: { type: Number, default: 0 },
  destinations: [{
    _id: false,
    platform: String, host: String, format: String,
    liveSec: Number, reconnects: Number, failures: Number, endState: String, lastReason: String,
  }],
  worst: [{ _id: false, atSec: Number, lengthSec: Number, kind: String, severity: String, text: String }],
  output: { type: Schema.Types.Mixed, default: null },
}, { timestamps: true });

export const StreamReport = mongoose.model<IStreamReport>('StreamReport', StreamReportSchema);
