import mongoose, { Document, Schema } from 'mongoose';

/**
 * One stream alert that really came in from a platform during a session
 * (follow, subscribe, tip, raid, command; services/alerts/sources.ts
 * ingestPlatformAlert), for the session's engagement report. Test alerts are
 * never logged. Only the kind, amount, currency, platform and time are kept:
 * no supporter name or message. Deleted with the session and the host's
 * account (services/sessionPurge.ts, services/accountDeletion.ts).
 */
export interface IAlertLog extends Document {
  sessionId: mongoose.Types.ObjectId;
  /** The session's host, for the account export and deletion. */
  userId: mongoose.Types.ObjectId;
  kind: string;
  amount?: number;
  currency?: string;
  source: string;
  at: Date;
}

const AlertLogSchema = new Schema<IAlertLog>({
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  kind: { type: String, required: true, maxlength: 16 },
  amount: { type: Number, min: 0 },
  currency: { type: String, maxlength: 8 },
  source: { type: String, required: true, maxlength: 24 },
  at: { type: Date, required: true },
});

export const AlertLog = mongoose.model<IAlertLog>('AlertLog', AlertLogSchema);
