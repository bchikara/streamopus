import mongoose, { Document, Schema } from 'mongoose';

/**
 * A "From your phone" link (services/phoneUpload.ts): lets a phone with no
 * sign-in add files to one show until it expires (30 minutes) or the owner
 * turns it off. Only the token's hash is kept. Deleted a day after expiry.
 */
export interface IPhoneUpload extends Document {
  tokenHash: string;
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  expiresAt: Date;
  revokedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PhoneUploadSchema = new Schema<IPhoneUpload>(
  {
    tokenHash: { type: String, required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date },
  },
  { timestamps: true },
);

PhoneUploadSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 3600 });

export const PhoneUpload = mongoose.model<IPhoneUpload>('PhoneUpload', PhoneUploadSchema);
