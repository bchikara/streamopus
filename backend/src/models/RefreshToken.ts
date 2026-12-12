import mongoose, { Document, Schema } from 'mongoose';

/**
 * One refresh token of a sign-in (services/signInSession). Only a hash of the
 * token is stored. Each refresh uses the token up and issues the next one in
 * the same family; a used token seen again means it was copied, and the whole
 * family is cancelled.
 */
export interface IRefreshToken extends Document {
  userId: mongoose.Types.ObjectId;
  /** Every token issued from one sign-in shares a family. */
  family: string;
  hash: string;
  /** The account token version at sign-in; a password reset or "sign out everywhere" ends the family. */
  tv: number;
  usedAt?: Date;
  expiresAt: Date;
  /** When the person last proved who they are (password, Google/GitHub, email link); carried through every rotation. */
  authAt?: Date;
  /** "Remember me": cookies outlive the browser and the sign-in lasts 30 idle days; otherwise one browser session and 1 idle day. */
  persist?: boolean;
  /** The sign-in came through single sign-on; carried through every rotation (services/sso/policy.ts refreshAllowed). */
  sso?: boolean;
  createdAt: Date;
}

const RefreshTokenSchema = new Schema<IRefreshToken>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    family: { type: String, required: true, index: true },
    hash: { type: String, required: true, unique: true },
    tv: { type: Number, default: 0 },
    usedAt: { type: Date },
    expiresAt: { type: Date, required: true },
    authAt: { type: Date },
    persist: { type: Boolean, default: true },
    sso: { type: Boolean },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

RefreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model<IRefreshToken>('RefreshToken', RefreshTokenSchema);
