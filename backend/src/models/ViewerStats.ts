import mongoose, { Document, Schema } from 'mongoose';
import type { DestStatus, Reading, ViewerSummary } from '../utils/viewerStats';

/**
 * Viewer numbers of one live stream of a session (tracker ana-live-viewers,
 * services/viewers/collector.ts). While live, one reading per destination
 * about every 30 s goes into `readings`; when the stream ends the summary is
 * worked out, the readings are thinned into `dests[].points` (at most 120 per
 * destination) and `readings` is emptied. Counts only: no viewer names, ids,
 * addresses or IPs are stored (Cue's own watch page counts distinct viewers
 * from salted hashes kept in Redis during the stream, then deleted).
 * Deleted with the session or the account (services/sessionPurge.ts).
 */

export interface ViewerDest {
  key: string;
  label: string;
  status: DestStatus;
  summary: ViewerSummary;
  points: Reading[];
}

export interface IViewerStats extends Document {
  sessionId: string;
  /** The session's host, for the account export. */
  userId: mongoose.Types.ObjectId;
  startedAt: Date;
  endedAt?: Date;
  lastReadAt?: Date;
  /** Full-detail readings while live; emptied when the stream ends. */
  readings: Array<Reading & { d: string }>;
  dests: ViewerDest[];
}

const ViewerStatsSchema = new Schema<IViewerStats>({
  sessionId: { type: String, required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  startedAt: { type: Date, required: true },
  endedAt: { type: Date },
  lastReadAt: { type: Date },
  readings: [{ _id: false, d: String, at: Number, n: Number }],
  dests: [{
    _id: false,
    key: String, label: String, status: String,
    summary: { avg: Number, peak: Number, peakAt: Number, watchSec: Number, unique: Number },
    points: [{ _id: false, at: Number, n: Number }],
  }],
}, { timestamps: true });

ViewerStatsSchema.index({ endedAt: 1, lastReadAt: 1 });

export const ViewerStats = mongoose.model<IViewerStats>('ViewerStats', ViewerStatsSchema, 'viewerstats');
