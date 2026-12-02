import mongoose, { Document, Schema } from 'mongoose';

/**
 * A person's own AI avatar (services/aiAvatar/, tracker `ai-avatars`): made
 * by the hosted avatar provider from a short clip of the account owner,
 * recorded or added in Cue. Only the owner's own likeness: the clip must be a
 * track the owner recorded or uploaded themselves, and the consent below is
 * required before anything is sent to the provider. Stock avatars are not
 * stored here (they come from the provider's list).
 *
 * Biometric data: the provider builds a face and voice model from the clip.
 * Deleting the avatar, or the account, deletes it on the provider's side
 * first (services/aiAvatar/cleanup.ts); see docs/legal/DATA_RETENTION.md and
 * OPEN_QUESTIONS (BIPA, GDPR Art. 9).
 */

export type AiAvatarStatus = 'training' | 'ready' | 'failed';

export interface IAvatarConsent {
  /** The exact statement shown and agreed to, and its version (utils/avatarRules.ts CONSENT_VERSION). */
  text: string;
  version: string;
  /** The full name the person typed as their signature. */
  signedName: string;
  agreedAt: Date;
  /** Which clip: the take, the track and its stored file at the time. */
  recordingId: mongoose.Types.ObjectId;
  trackId: mongoose.Types.ObjectId;
  clipKey: string;
}

export interface IAiAvatar extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  /** The avatar provider that holds the model (services/aiProviders, AVATAR_PROVIDER). */
  provider: string;
  /** The provider's id for it; absent until the provider accepted the clip. */
  providerAvatarId?: string;
  status: AiAvatarStatus;
  consent: IAvatarConsent;
  /** When the training was last looked at (the poll turn). */
  checkedAt?: Date;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ConsentSchema = new Schema<IAvatarConsent>({
  text: { type: String, required: true },
  version: { type: String, required: true },
  signedName: { type: String, required: true },
  agreedAt: { type: Date, required: true },
  recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true },
  trackId: { type: Schema.Types.ObjectId, ref: 'Track', required: true },
  clipKey: { type: String, required: true },
}, { _id: false });

const AiAvatarSchema = new Schema<IAiAvatar>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, maxlength: 60 },
    provider: { type: String, required: true },
    providerAvatarId: { type: String },
    status: { type: String, enum: ['training', 'ready', 'failed'], required: true },
    consent: { type: ConsentSchema, required: true },
    checkedAt: { type: Date },
    error: { type: String },
  },
  { timestamps: true, collection: 'aiavatars' },
);
/**
 * One avatar in training per person, held by the database: two requests at
 * once cannot both start a (paid) training. services/aiAvatar/avatars.ts
 * answers the duplicate as 409 `avatar-training`.
 */
AiAvatarSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { status: 'training' }, name: 'one_training_per_user' });

export const AiAvatar = mongoose.model<IAiAvatar>('AiAvatar', AiAvatarSchema);
export default AiAvatar;
