import mongoose, { Document, Schema } from 'mongoose';

/**
 * A phone used as one person's extra camera in a studio session
 * (services/phoneCamera.ts). Made by "Add phone camera", spent once by the
 * phone (`claimedAt`, which then holds `keyHash`), turned off when the person
 * leaves, is removed, makes a new one, or the session ends. Only hashes are
 * stored. Deleted a day after it was turned off or its link expired unused.
 */
export interface IPhoneCamera extends Document {
  tokenHash: string;
  keyHash?: string;
  userId: mongoose.Types.ObjectId;
  sessionId: mongoose.Types.ObjectId;
  projectId?: mongoose.Types.ObjectId;
  /** The link must be opened before this. */
  expiresAt: Date;
  claimedAt?: Date;
  /** Last call from the phone (state poll), to say "connected" honestly. */
  seenAt?: Date;
  revokedAt?: Date;
  revokeReason?: string;
  /** The crew put it on stage (it is drawn only while its owner is on stage too). */
  onStage: boolean;
  /** Takes the server told this phone to record (services/phoneCamera.ts phoneTake): the only ones it may upload to. */
  takes: string[];
  /** When the document may be removed (TTL). */
  purgeAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PhoneCameraSchema = new Schema<IPhoneCamera>(
  {
    tokenHash: { type: String, required: true, unique: true },
    keyHash: { type: String, unique: true, sparse: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project' },
    expiresAt: { type: Date, required: true },
    claimedAt: { type: Date },
    seenAt: { type: Date },
    revokedAt: { type: Date },
    revokeReason: { type: String, maxlength: 40 },
    onStage: { type: Boolean, default: false },
    takes: { type: [String], default: [] },
    purgeAt: { type: Date, required: true },
  },
  { timestamps: true },
);

PhoneCameraSchema.index({ sessionId: 1, userId: 1, revokedAt: 1 });
PhoneCameraSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const PhoneCamera = mongoose.model<IPhoneCamera>('PhoneCamera', PhoneCameraSchema);
