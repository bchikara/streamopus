import mongoose, { Document, Schema } from 'mongoose';

/**
 * A cloned voice and the consent it was made with (utils/voiceConsentRules.ts,
 * services/voiceClone/). `awaiting-consent`: someone else's voice whose owner
 * has not yet said the consent phrase on the link (`request`), so nothing may
 * be made from it; `consented`: consent on file (`consent`), by checkbox for
 * one's own voice or by the spoken phrase (its recording at `consent.audioKey`).
 * Workspace-scoped; deleted with the workspace, the maker's account, or by
 * the maker or an owner/admin (the consent recording goes with it).
 */

export type VoiceCloneStatus = 'awaiting-consent' | 'consented';

export interface IVoiceConsent {
  method: 'checkbox' | 'spoken';
  statement: string;
  version: string;
  signedName: string;
  at: Date;
  /** The signed-in person who ticked the box (own voice). */
  userId?: mongoose.Types.ObjectId;
  /** The spoken phrase's recording, and its sha256, kept as the proof. */
  audioKey?: string;
  audioSha256?: string;
}

export interface IVoiceClone extends Document {
  workspaceId: mongoose.Types.ObjectId;
  /** Who made it (asked for it). */
  userId: mongoose.Types.ObjectId;
  name: string;
  whose: 'mine' | 'someone';
  /** The voice's owner as the maker named them (someone else's voice). */
  subjectName?: string;
  /**
   * The Cue account the voice belongs to (the track's participant). Only
   * that account, signed in, may give the spoken consent; the link goes to
   * it by email and inbox, never to the maker.
   */
  subjectUserId?: mongoose.Types.ObjectId;
  source: { recordingId: mongoose.Types.ObjectId; trackId: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId };
  status: VoiceCloneStatus;
  consent?: IVoiceConsent;
  /** The open consent link: only its sha256 and when it ends. */
  request?: { tokenHash: string; expiresAt: Date; phrase: string };
  createdAt: Date;
  updatedAt: Date;
}

const ConsentSchema = new Schema<IVoiceConsent>({
  method: { type: String, enum: ['checkbox', 'spoken'], required: true },
  statement: { type: String, required: true },
  version: { type: String, required: true },
  signedName: { type: String, required: true },
  at: { type: Date, required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User' },
  audioKey: { type: String },
  audioSha256: { type: String },
}, { _id: false });

const VoiceCloneSchema = new Schema<IVoiceClone>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, maxlength: 80 },
    whose: { type: String, enum: ['mine', 'someone'], required: true },
    subjectName: { type: String, maxlength: 80 },
    subjectUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    source: {
      type: new Schema({ recordingId: { type: Schema.Types.ObjectId, required: true }, trackId: { type: Schema.Types.ObjectId, required: true }, projectId: { type: Schema.Types.ObjectId, required: true } }, { _id: false }),
      required: true,
    },
    status: { type: String, enum: ['awaiting-consent', 'consented'], required: true },
    consent: { type: ConsentSchema },
    request: { type: new Schema({ tokenHash: { type: String, required: true }, expiresAt: { type: Date, required: true }, phrase: { type: String, required: true } }, { _id: false }) },
  },
  { timestamps: true },
);

VoiceCloneSchema.index({ 'request.tokenHash': 1 }, { unique: true, partialFilterExpression: { 'request.tokenHash': { $type: 'string' } } });
VoiceCloneSchema.index({ 'source.recordingId': 1 });

export const VoiceClone = mongoose.model<IVoiceClone>('VoiceClone', VoiceCloneSchema);
