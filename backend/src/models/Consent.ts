import mongoose, { Document, Schema } from 'mongoose';

/**
 * One person's agreement to be recorded in one session (utils/recordingConsent.ts).
 * Kept as evidence for the host who owns the recordings: it lists the exact
 * text shown, its version, when, and the takes made while they were on stage.
 * No IP address is stored, only the country a CDN reported, if any.
 *
 * When the guest deletes their account the record stays for the host but is
 * anonymised (userId and name removed, country dropped). When the host deletes
 * their account every record of their sessions goes with it.
 */
export interface IConsent extends Document {
  /** Who agreed. Unset once anonymised. */
  userId?: mongoose.Types.ObjectId | null;
  sessionId: mongoose.Types.ObjectId;
  /** The session's owner, who keeps this record for the recordings they own. */
  hostId: mongoose.Types.ObjectId;
  role: 'host' | 'guest';
  /** Their name in the studio when they agreed ("Deleted guest" once anonymised). */
  name: string;
  textVersion: string;
  text: string;
  termsUrl?: string;
  /** Takes recorded while they were on stage (the client's take ids). */
  recordingIds: string[];
  /** Where they agreed: the green room's Join, the stage prompt, or the host starting a take. */
  via: 'join' | 'stage' | 'take-start';
  country?: string;
  anonymisedAt?: Date;
  createdAt: Date;
}

const ConsentSchema = new Schema<IConsent>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true },
    hostId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['host', 'guest'], required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    textVersion: { type: String, required: true },
    text: { type: String, required: true, maxlength: 600 },
    termsUrl: { type: String },
    recordingIds: { type: [String], default: [] },
    via: { type: String, enum: ['join', 'stage', 'take-start'], required: true },
    country: { type: String, maxlength: 2 },
    anonymisedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// One record per person per session: agreeing again changes nothing.
ConsentSchema.index({ sessionId: 1, userId: 1 }, { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } });
// Every lookup in a session ({ sessionId, userId } or { sessionId, userId: { $in } }: consent at Join, the take's
// gate, the host's record, the takes on each record). The unique index above is partial, and the planner uses a
// partial index only when the query repeats its filter ({ userId: { $type: 'objectId' } }), so each of these read
// the whole collection: 13 s for the host's record at take start on a loaded check database (rec-start-fast).
// Mongoose builds it at start-up (createIndex, idempotent, no downtime).
ConsentSchema.index({ sessionId: 1 });
ConsentSchema.index({ userId: 1 });
ConsentSchema.index({ hostId: 1 });

export const Consent = mongoose.model<IConsent>('Consent', ConsentSchema);
