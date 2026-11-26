import mongoose, { Document, Schema } from 'mongoose';

/**
 * An attendance certificate issued to one webinar registrant. Holds what the
 * public verification page shows (name, event, date, minutes, issuer) as it
 * was at issue time, so it still verifies after the registrant row is purged
 * by the retention sweep. No email address is kept here. Deleted with the
 * session and with the host's account (docs/legal/DATA_RETENTION.md).
 */
export interface ICertificate extends Document {
  webinarId: mongoose.Types.ObjectId;
  sessionId: mongoose.Types.ObjectId;
  /** The host. */
  userId: mongoose.Types.ObjectId;
  /** Null once the registrant row was deleted by retention. */
  registrantId?: mongoose.Types.ObjectId | null;
  /** CUE-XXXX-XXXX-XXXX (utils/certificateRules.ts). */
  code: string;
  name: string;
  event: string;
  issuer: string;
  /** The show's start (ms). */
  eventAt: number;
  minutes: number;
  via: 'live' | 'replay';
  issuedAt: Date;
  emailedAt?: Date;
  revokedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const CertificateSchema = new Schema<ICertificate>({
  webinarId: { type: Schema.Types.ObjectId, ref: 'Webinar', required: true },
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  registrantId: { type: Schema.Types.ObjectId, ref: 'Registrant', default: null },
  code: { type: String, required: true, unique: true },
  name: { type: String, required: true, maxlength: 100 },
  event: { type: String, required: true, maxlength: 200 },
  issuer: { type: String, required: true, maxlength: 100 },
  eventAt: { type: Number, required: true },
  minutes: { type: Number, required: true },
  via: { type: String, enum: ['live', 'replay'], required: true },
  issuedAt: { type: Date, required: true },
  emailedAt: { type: Date },
  revokedAt: { type: Date },
}, { timestamps: true });

CertificateSchema.index({ webinarId: 1, registrantId: 1 }, { unique: true, partialFilterExpression: { registrantId: { $type: 'objectId' } } });

export default mongoose.model<ICertificate>('Certificate', CertificateSchema);
