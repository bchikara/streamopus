import mongoose, { Document, Schema } from 'mongoose';

/**
 * One chat line from a webinar's view-only audience (utils/audienceRules.ts).
 * The attendee's name is copied from their registration; no email, no IP.
 * Hidden lines stay for the host (moderation record) until the registrants
 * are purged. Deleted with the registrants (services/webinarRetention.ts),
 * with the registrant, the session and the host's account
 * (services/webinarService.ts deleteWebinarsOf).
 */
export interface IAudienceMessage extends Document {
  webinarId: mongoose.Types.ObjectId;
  sessionId: mongoose.Types.ObjectId;
  /** The host (session owner), so account export and deletion find these rows. */
  userId: mongoose.Types.ObjectId;
  registrantId: mongoose.Types.ObjectId;
  name: string;
  text: string;
  hiddenAt?: Date | null;
  /** The member badge shown next to the name (the tier's name), set when written by a member (services/money/memberAccess.ts). */
  badge?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AudienceMessageSchema = new Schema<IAudienceMessage>({
  webinarId: { type: Schema.Types.ObjectId, ref: 'Webinar', required: true, index: true },
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  registrantId: { type: Schema.Types.ObjectId, ref: 'Registrant', required: true, index: true },
  name: { type: String, required: true, maxlength: 100 },
  text: { type: String, required: true, maxlength: 500 },
  hiddenAt: { type: Date, default: null },
  badge: { type: String, maxlength: 60 },
}, { timestamps: true });

AudienceMessageSchema.index({ sessionId: 1, createdAt: -1 });

export default mongoose.model<IAudienceMessage>('AudienceMessage', AudienceMessageSchema);
