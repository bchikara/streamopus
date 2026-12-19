import mongoose, { Document, Schema } from 'mongoose';

/**
 * A guest's signed release: write once, never changed (every update path on
 * the model throws; only deletion with the host's account or the retention
 * rule removes it). It keeps the exact text signed and its SHA-256, the
 * version, the typed name, when, where they signed (booking page, booking
 * link or green room) and the country a CDN reported. The raw IP address is
 * never stored (same rule as recording consent, utils/recordingConsent.ts).
 */
export interface IReleaseSignature extends Document {
  hostId: mongoose.Types.ObjectId;
  bookingId: mongoose.Types.ObjectId;
  sessionId: mongoose.Types.ObjectId;
  formId: mongoose.Types.ObjectId;
  formName: string;
  version: number;
  text: string;
  textSha256: string;
  signedName: string;
  guestEmail: string;
  /** The studio identity that signed in the green room, when it was there. */
  userId?: mongoose.Types.ObjectId | null;
  via: 'booking' | 'link' | 'greenroom';
  country?: string;
  signedAt: Date;
}

const ReleaseSignatureSchema = new Schema<IReleaseSignature>({
  hostId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  bookingId: { type: Schema.Types.ObjectId, ref: 'GuestBooking', required: true, immutable: true },
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, immutable: true },
  formId: { type: Schema.Types.ObjectId, ref: 'ReleaseForm', required: true, immutable: true },
  formName: { type: String, required: true, maxlength: 80, immutable: true },
  version: { type: Number, required: true, immutable: true },
  text: { type: String, required: true, maxlength: 6000, immutable: true },
  textSha256: { type: String, required: true, immutable: true },
  signedName: { type: String, required: true, maxlength: 80, immutable: true },
  guestEmail: { type: String, required: true, maxlength: 200, immutable: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', default: null, immutable: true },
  via: { type: String, enum: ['booking', 'link', 'greenroom'], required: true, immutable: true },
  country: { type: String, maxlength: 2, immutable: true },
  signedAt: { type: Date, required: true, immutable: true },
});

// One signature per booking: signing again changes nothing.
ReleaseSignatureSchema.index({ bookingId: 1 }, { unique: true });
ReleaseSignatureSchema.index({ hostId: 1, signedAt: -1 });

const refuse = (): never => { throw new Error('A signed release cannot be changed.'); };
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace'] as const) {
  ReleaseSignatureSchema.pre(op, refuse);
}
ReleaseSignatureSchema.pre('save', function guard(next) {
  if (!this.isNew) return next(new Error('A signed release cannot be changed.'));
  next();
});

export const ReleaseSignature = mongoose.model<IReleaseSignature>('ReleaseSignature', ReleaseSignatureSchema);
