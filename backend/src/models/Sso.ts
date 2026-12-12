import mongoose, { Document, Schema } from 'mongoose';

/**
 * Workspace single sign-on (adv-sso; services/sso/, rules utils/ssoRules.ts).
 *
 * - SsoConnection: one OpenID Connect connection per team workspace (issuer,
 *   client id, client secret sealed with secretBox 'platform-tokens', default
 *   role for people it adds, MFA policy). `testedAt`: a test sign-in through
 *   it worked; it can be turned on only after that.
 * - SsoDomain: an email domain the workspace claims, proved by a DNS TXT
 *   record. A domain is verified for one workspace at most (unique partial
 *   index). `requireSso`: every account on that domain signs in through the
 *   workspace's SSO (the owner keeps a password sign-in, break-glass).
 * - SsoIdentity: the identity provider's (issuer, sub) linked to a Cue account;
 *   after the first sign-in the account is found by this, never by email.
 * - SsoAttempt: a sign-in on its way through the provider: state, nonce and
 *   PKCE verifier (sealed), bound to the browser by a cookie (only its hash
 *   kept); single use, 10 minutes.
 */

type Id = mongoose.Types.ObjectId;

export const SSO_PROVIDERS = ['okta', 'entra', 'google', 'oidc'] as const;
export type SsoProvider = (typeof SSO_PROVIDERS)[number];
export const MFA_POLICIES = ['ask', 'trust-idp'] as const;
export type MfaPolicy = (typeof MFA_POLICIES)[number];

export interface ISsoConnection extends Document {
  workspaceId: Id;
  provider: SsoProvider;
  issuer: string;
  clientId: string;
  /** Sealed; select: false. */
  clientSecret: string;
  defaultRole: 'admin' | 'editor' | 'viewer';
  /** ask: a Cue code after SSO like a password; trust-idp: no Cue code when the provider says it did MFA. */
  mfaPolicy: MfaPolicy;
  enabled: boolean;
  testedAt?: Date | null;
  testedBy?: Id | null;
  createdBy: Id;
  updatedBy: Id;
  createdAt: Date;
  updatedAt: Date;
}

const ConnectionSchema = new Schema<ISsoConnection>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, unique: true },
  provider: { type: String, enum: SSO_PROVIDERS, required: true },
  issuer: { type: String, required: true, maxlength: 300 },
  clientId: { type: String, required: true, maxlength: 300 },
  clientSecret: { type: String, required: true, select: false },
  defaultRole: { type: String, enum: ['admin', 'editor', 'viewer'], default: 'viewer' },
  mfaPolicy: { type: String, enum: MFA_POLICIES, default: 'ask' },
  enabled: { type: Boolean, default: false },
  testedAt: { type: Date, default: null },
  testedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

export interface ISsoDomain extends Document {
  workspaceId: Id;
  domain: string;
  /** The TXT value to publish (not a secret: it only proves who controls the DNS). */
  token: string;
  verifiedAt?: Date | null;
  checkedAt?: Date | null;
  requireSso: boolean;
  addedBy: Id;
  createdAt: Date;
}

const DomainSchema = new Schema<ISsoDomain>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  domain: { type: String, required: true, lowercase: true, trim: true, maxlength: 253 },
  token: { type: String, required: true },
  verifiedAt: { type: Date, default: null },
  checkedAt: { type: Date, default: null },
  requireSso: { type: Boolean, default: false },
  addedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

DomainSchema.index({ workspaceId: 1, domain: 1 }, { unique: true });
// A domain is proved for one workspace only: the first to verify it holds it.
DomainSchema.index({ domain: 1 }, { unique: true, partialFilterExpression: { verifiedAt: { $type: 'date' } }, name: 'one_verified_owner' });

export interface ISsoIdentity extends Document {
  issuer: string;
  sub: string;
  userId: Id;
  workspaceId: Id;
  email: string;
  linkedAt: Date;
  lastAt: Date;
}

const IdentitySchema = new Schema<ISsoIdentity>({
  issuer: { type: String, required: true, maxlength: 300 },
  sub: { type: String, required: true, maxlength: 255 },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  email: { type: String, maxlength: 320 },
  linkedAt: { type: Date, default: Date.now },
  lastAt: { type: Date, default: Date.now },
}, { versionKey: false });

IdentitySchema.index({ issuer: 1, sub: 1 }, { unique: true });

export interface ISsoAttempt extends Document {
  stateHash: string;
  bindHash: string;
  workspaceId: Id;
  purpose: 'signin' | 'test';
  /** Sealed: the nonce and the PKCE verifier. */
  nonceSealed: string;
  verifierSealed: string;
  redirectUri: string;
  /** The person who started a test (purpose 'test'). */
  userId?: Id | null;
  redirect?: string | null;
  remember: boolean;
  expiresAt: Date;
}

const AttemptSchema = new Schema<ISsoAttempt>({
  stateHash: { type: String, required: true, unique: true },
  bindHash: { type: String, required: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  purpose: { type: String, enum: ['signin', 'test'], required: true },
  nonceSealed: { type: String, required: true },
  verifierSealed: { type: String, required: true },
  redirectUri: { type: String, required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  redirect: { type: String, default: null },
  remember: { type: Boolean, default: true },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });

AttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const SsoConnection = mongoose.model<ISsoConnection>('SsoConnection', ConnectionSchema);
export const SsoDomain = mongoose.model<ISsoDomain>('SsoDomain', DomainSchema);
export const SsoIdentity = mongoose.model<ISsoIdentity>('SsoIdentity', IdentitySchema);
export const SsoAttempt = mongoose.model<ISsoAttempt>('SsoAttempt', AttemptSchema);
