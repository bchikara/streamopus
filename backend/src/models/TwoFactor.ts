import mongoose, { Schema } from 'mongoose';
import type { SignInMethod } from '../utils/twoStepRules';

/**
 * Two-step sign-in (services/twoStep/). One TwoFactor row per account that
 * has started or finished setup. The authenticator secret is sealed like the
 * platform tokens (utils/secretBox 'platform-tokens') and never selected by
 * default; recovery codes are kept only as SHA-256 (utils/totp.ts).
 */

type Id = mongoose.Types.ObjectId;

export interface IRecoveryEntry { hash: string; usedAt?: Date | null }

export interface ITwoFactor {
  _id: Id;
  userId: Id;
  /** Sealed Base32 secret; set once a code from the app confirmed it. */
  secret?: string;
  /** Sealed secret of a setup in progress, and when it started (lasts 30 min). */
  pendingSecret?: string;
  pendingAt?: Date | null;
  enabledAt?: Date | null;
  /** The last TOTP step accepted: a code works once (replay protection). */
  lastStep?: number | null;
  recovery: IRecoveryEntry[];
  /** Ask for a code after Google/GitHub sign-in too. */
  alwaysAsk?: boolean;
  /** Wrong codes in the current window (utils/twoStepRules.ts failureVerdict). */
  failures?: { count?: number; since?: Date | null };
  createdAt: Date;
  updatedAt: Date;
}

const TwoFactorSchema = new Schema<ITwoFactor>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  secret: { type: String, select: false },
  pendingSecret: { type: String, select: false },
  pendingAt: { type: Date, default: null },
  enabledAt: { type: Date, default: null },
  lastStep: { type: Number, default: null },
  recovery: { type: [{ hash: { type: String, required: true }, usedAt: { type: Date, default: null }, _id: false }], default: [], select: false },
  alwaysAsk: { type: Boolean, default: false },
  failures: { count: { type: Number, default: 0 }, since: { type: Date, default: null } },
}, { timestamps: true });

export const TwoFactor = mongoose.model<ITwoFactor>('TwoFactor', TwoFactorSchema);

/** A browser that gave a code with "Remember this device": no code for 30 days. Only the cookie's hash is stored. */
/** `tv`: the account's token version when remembered; a password reset, sign out everywhere, turning two-step on or a suspension raises it, and the device is asked again. */
export interface ITrustedDevice { _id: Id; userId: Id; hash: string; label: string; tv: number; expiresAt: Date; createdAt: Date }

const TrustedDeviceSchema = new Schema<ITrustedDevice>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  hash: { type: String, required: true, unique: true },
  label: { type: String, default: '' },
  tv: { type: Number, required: true },
  expiresAt: { type: Date, required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });
TrustedDeviceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const TrustedDevice = mongoose.model<ITrustedDevice>('TrustedDevice', TrustedDeviceSchema);

/**
 * A sign-in waiting for its code: the first factor passed, nothing signed in
 * yet. The browser holds a random cookie; only its hash is here. 10 minutes,
 * at most 5 codes, then the person starts again.
 */
export interface ITwoStepChallenge {
  _id: Id; userId: Id; hash: string; method: SignInMethod; remember: boolean; redirect?: string | null; attempts: number; expiresAt: Date;
}

const ChallengeSchema = new Schema<ITwoStepChallenge>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  hash: { type: String, required: true, unique: true },
  method: { type: String, enum: ['password', 'email-link', 'google', 'github', 'sso'], required: true },
  remember: { type: Boolean, default: true },
  redirect: { type: String, default: null },
  attempts: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true },
});
ChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const TwoStepChallenge = mongoose.model<ITwoStepChallenge>('TwoStepChallenge', ChallengeSchema);

/**
 * One finished sign-in, for Settings > Sign-in & security "Recent sign-ins"
 * and the new-device email: a device label ("Chrome on macOS"), the country
 * from the edge's header (no address is kept), and the sign-in's refresh
 * family so it can be ended. 180 days.
 */
export interface ISignInEvent {
  _id: Id; userId: Id; at: Date; method: SignInMethod; device: string; country?: string | null;
  deviceHash?: string | null; family: string; twoStep: boolean; expiresAt: Date;
}

const SignInEventSchema = new Schema<ISignInEvent>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  at: { type: Date, required: true },
  method: { type: String, enum: ['password', 'email-link', 'google', 'github', 'sso'], required: true },
  device: { type: String, default: 'Unknown browser' },
  country: { type: String, default: null },
  deviceHash: { type: String, default: null },
  family: { type: String, required: true },
  twoStep: { type: Boolean, default: false },
  expiresAt: { type: Date, required: true },
});
SignInEventSchema.index({ userId: 1, at: -1 });
SignInEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const SignInEvent = mongoose.model<ISignInEvent>('SignInEvent', SignInEventSchema);
