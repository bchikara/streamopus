import mongoose, { Document, Schema } from 'mongoose';

/**
 * A YouTube channel, TikTok account, Instagram professional account,
 * Facebook Page, LinkedIn member, X account or Twitch channel connected to a
 * workspace, for publishing and for going live by signing in
 * (services/social/accounts.ts; `scopes` say which it was allowed). Tokens are sealed with
 * utils/secretBox ('platform-tokens') and never leave the server; the API
 * only ever shows name, handle, picture and status. Editors of the
 * workspace may publish with it; the person who connected it, or an
 * owner/admin, may disconnect it, which revokes the tokens at the platform.
 */

export type SocialAccountStatus = 'connected' | 'reconnect';
export const ACCOUNT_PLATFORMS = ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x', 'twitch'] as const;
export type AccountPlatform = (typeof ACCOUNT_PLATFORMS)[number];

export interface ISocialAccount extends Document {
  workspaceId: mongoose.Types.ObjectId;
  /** Who connected it (their own channel). */
  userId: mongoose.Types.ObjectId;
  platform: AccountPlatform;
  /** Channel id (YouTube), open_id (TikTok), Instagram user id, Page id (Facebook), member id (LinkedIn sub), user id (X) or user id (Twitch). */
  externalId: string;
  /** Instagram/Facebook: the Page whose token publishes (for Instagram, the Page it is linked to). */
  metaPageId?: string;
  /** Instagram/Facebook: the Meta user who connected it (revoke goes to this id). */
  metaUserId?: string;
  name: string;
  handle?: string;
  avatarUrl?: string;
  scopes: string[];
  accessSealed: string;
  refreshSealed?: string;
  expiresAt: Date;
  refreshExpiresAt?: Date;
  status: SocialAccountStatus;
  /** Plain words on why it needs reconnecting. */
  lastError?: string;
  /** When Cue lost access (status went to reconnect): one alert per loss (services/social/accountLoss.ts). */
  lostAt?: Date;
  /** The end date the people were last warned about (services/social/expiryWatch.ts), so each end is warned about once. */
  expiryWarnedFor?: Date;
  connectedAt: Date;
  /** LinkedIn: Company Pages the member administers (organization posting only). */
  organizations?: Array<{ urn: string; name: string }>;
  /** X: how long a post may be for this account (280, more with a paid subscription). */
  textLimit?: number;
  createdAt: Date;
  updatedAt: Date;
}

const SocialAccountSchema = new Schema<ISocialAccount>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    platform: { type: String, enum: ACCOUNT_PLATFORMS, required: true },
    externalId: { type: String, required: true },
    metaPageId: { type: String },
    metaUserId: { type: String, index: true, sparse: true },
    name: { type: String, required: true },
    handle: { type: String },
    avatarUrl: { type: String },
    scopes: { type: [String], default: [] },
    accessSealed: { type: String, required: true, select: false },
    refreshSealed: { type: String, select: false },
    expiresAt: { type: Date, required: true },
    refreshExpiresAt: { type: Date },
    status: { type: String, enum: ['connected', 'reconnect'], default: 'connected' },
    lastError: { type: String },
    lostAt: { type: Date },
    expiryWarnedFor: { type: Date },
    connectedAt: { type: Date, default: () => new Date() },
    organizations: { type: [new Schema({ urn: String, name: String }, { _id: false })], default: undefined },
    textLimit: { type: Number },
  },
  { timestamps: true },
);

SocialAccountSchema.index({ workspaceId: 1, platform: 1, externalId: 1 }, { unique: true });

export const SocialAccount = mongoose.model<ISocialAccount>('SocialAccount', SocialAccountSchema);

/**
 * One connect in progress: the state sent to the platform (only its SHA-256
 * kept), bound to the browser that started it by a cookie (its SHA-256 in
 * `bindHash`), the PKCE verifier sealed, and who and where it is for. Used
 * once (deleted when the platform sends the person back); gone after 10 min.
 */
export interface ISocialOAuthState extends Document {
  stateHash: string;
  bindHash: string;
  platform: AccountPlatform;
  userId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  /** What the connect is for ('publish', 'live'): decides the scopes asked and checked. */
  purposes: string[];
  verifierSealed?: string;
  redirectUri: string;
  /** Where the person goes after connecting: Settings (default) or Publish (a reconnect from its banner). */
  back?: 'publish';
  expiresAt: Date;
}

const SocialOAuthStateSchema = new Schema<ISocialOAuthState>({
  stateHash: { type: String, required: true, unique: true },
  bindHash: { type: String, required: true },
  platform: { type: String, enum: ACCOUNT_PLATFORMS, required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  purposes: { type: [String], default: [] },
  verifierSealed: { type: String },
  redirectUri: { type: String, required: true },
  back: { type: String, enum: ['publish'] },
  expiresAt: { type: Date, required: true },
});
SocialOAuthStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const SocialOAuthState = mongoose.model<ISocialOAuthState>('SocialOAuthState', SocialOAuthStateSchema);
