import mongoose, { Document, Schema } from 'mongoose';
import type { FieldAnswer } from '../utils/webinarRules';

/**
 * One person registered for a webinar. Their watch link is never stored: only
 * its SHA-256 and the nonce it is derived from (utils/watchToken.ts). Kept as
 * docs/legal/DATA_RETENTION.md says: deleted N days after the show unless the
 * host exported the list, and with the show or the host's account.
 */
export interface IRegistrant extends Document {
  webinarId: mongoose.Types.ObjectId;
  sessionId: mongoose.Types.ObjectId;
  /** The host (owner of the session), so account deletion and export find these rows. */
  userId: mongoose.Types.ObjectId;
  email: string;
  name: string;
  answers: FieldAnswer[];
  consentAt: Date;
  consentText: string;
  /** The visitor's own time zone (from their browser), so emails show their local time. */
  timezone?: string;
  nonce: string;
  tokenHash: string;
  /** While WATCH_TOKEN_SECRET replaces JWT_SECRET: the hash of the link signed with the new secret (services/watchTokenMigration.ts). */
  tokenHashAlt?: string;
  unsubscribedAt?: Date;
  lastWatchedAt?: Date;
  /**
   * Watch time for attendance certificates, kept to the minimum: seconds
   * watched live and on the replay, and the last credited beat
   * (services/certificateService.ts recordBeat). Deleted with the registrant.
   */
  watch?: { liveSec: number; replaySec: number; beatAt?: Date | null };
  /**
   * The view-only audience (utils/audienceRules.ts): muted from chat by the
   * host, hand raised, invited to the stage and when that invite was used.
   * Deleted with the registrant.
   */
  audience?: { mutedAt?: Date | null; handAt?: Date | null; invitedAt?: Date | null; joinedAt?: Date | null };
  createdAt: Date;
  updatedAt: Date;
}

const RegistrantSchema = new Schema<IRegistrant>({
  webinarId: { type: Schema.Types.ObjectId, ref: 'Webinar', required: true },
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 200 },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  answers: { type: [{ _id: false, fieldId: String, label: String, value: String }], default: [] },
  consentAt: { type: Date, required: true },
  consentText: { type: String, required: true },
  timezone: { type: String, maxlength: 64 },
  nonce: { type: String, required: true },
  tokenHash: { type: String, required: true, unique: true },
  tokenHashAlt: { type: String, unique: true, sparse: true },
  unsubscribedAt: { type: Date },
  lastWatchedAt: { type: Date },
  watch: {
    liveSec: { type: Number, default: 0 },
    replaySec: { type: Number, default: 0 },
    beatAt: { type: Date, default: null },
  },
  audience: {
    mutedAt: { type: Date, default: null },
    handAt: { type: Date, default: null },
    invitedAt: { type: Date, default: null },
    joinedAt: { type: Date, default: null },
  },
}, { timestamps: true });

RegistrantSchema.index({ webinarId: 1, email: 1 }, { unique: true });
RegistrantSchema.index({ webinarId: 1, createdAt: 1 });

export default mongoose.model<IRegistrant>('Registrant', RegistrantSchema);
