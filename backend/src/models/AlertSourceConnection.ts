import mongoose, { Document, Schema } from 'mongoose';

/**
 * Where a host's stream alerts come from (services/alerts/sources/): one row
 * per person and platform. Twitch holds OAuth tokens; Streamlabs and
 * StreamElements hold the token the person pasted; Ko-fi holds the
 * verification token the person pasted and a random `hookId` that names its
 * webhook address; YouTube holds no token of its own and reads live chat
 * through the person's connected YouTube channel (`socialAccountId`,
 * Settings > Connected accounts). Every token is sealed with utils/secretBox
 * ('platform-tokens'), never selected by default and never in the data
 * download.
 */

export const ALERT_SOURCE_PLATFORMS = ['twitch', 'youtube', 'streamlabs', 'streamelements', 'kofi'] as const;
export type AlertSourcePlatform = (typeof ALERT_SOURCE_PLATFORMS)[number];
export const isAlertSourcePlatform = (v: unknown): v is AlertSourcePlatform => ALERT_SOURCE_PLATFORMS.includes(v as AlertSourcePlatform);

export interface IAlertSourceConnection extends Document {
  userId: mongoose.Types.ObjectId;
  platform: AlertSourcePlatform;
  /** The person's switch: off keeps the connection but listens to nothing. */
  enabled: boolean;
  /** Twitch user id, StreamElements channel id, YouTube channel id. */
  externalId?: string;
  name: string;
  /** YouTube: the connected channel (SocialAccount) whose live chat is read. */
  socialAccountId?: mongoose.Types.ObjectId;
  /** Ko-fi: the random id in the webhook address (not a secret on its own: the verification token is checked too). */
  hookId?: string;
  scopes: string[];
  accessSealed?: string;
  refreshSealed?: string;
  expiresAt?: Date;
  status: 'connected' | 'reconnect';
  lastError?: string;
  connectedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const AlertSourceConnectionSchema = new Schema<IAlertSourceConnection>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    platform: { type: String, enum: ALERT_SOURCE_PLATFORMS, required: true },
    enabled: { type: Boolean, default: true },
    externalId: { type: String },
    name: { type: String, required: true },
    socialAccountId: { type: Schema.Types.ObjectId, ref: 'SocialAccount' },
    hookId: { type: String },
    scopes: { type: [String], default: [] },
    accessSealed: { type: String, select: false },
    refreshSealed: { type: String, select: false },
    expiresAt: { type: Date },
    status: { type: String, enum: ['connected', 'reconnect'], default: 'connected' },
    lastError: { type: String },
    connectedAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true },
);

AlertSourceConnectionSchema.index({ userId: 1, platform: 1 }, { unique: true });
AlertSourceConnectionSchema.index({ hookId: 1 }, { unique: true, sparse: true });

export const AlertSourceConnection = mongoose.model<IAlertSourceConnection>('AlertSourceConnection', AlertSourceConnectionSchema);

/** One Twitch connect in progress: SHA-256 of state and of the browser-binding cookie; single use, 10 minutes. */
export interface IAlertOAuthState extends Document {
  stateHash: string;
  bindHash: string;
  userId: mongoose.Types.ObjectId;
  redirectUri: string;
  expiresAt: Date;
}

const AlertOAuthStateSchema = new Schema<IAlertOAuthState>({
  stateHash: { type: String, required: true, unique: true },
  bindHash: { type: String, required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  redirectUri: { type: String, required: true },
  expiresAt: { type: Date, required: true },
});
AlertOAuthStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AlertOAuthState = mongoose.model<IAlertOAuthState>('AlertOAuthState', AlertOAuthStateSchema);
