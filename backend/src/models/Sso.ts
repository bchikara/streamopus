import mongoose, { Document, Schema } from 'mongoose';

/**
 * Workspace single sign-on (adv-sso; services/sso/, rules utils/ssoRules.ts).
 *
 * - SsoConnection: one connection per team workspace, OpenID Connect (issuer,
 *   client id, client secret sealed with secretBox 'platform-tokens') or SAML
 *   2.0 (IdP entity ID, sign-on address, signing certificates), default
 *   role for people it adds, MFA policy. `testedAt`: a test sign-in through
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

export const SSO_PROVIDERS = ['okta', 'entra', 'google', 'oidc', 'saml'] as const;
export const SSO_PROTOCOLS = ['oidc', 'saml'] as const;
export type SsoProtocol = (typeof SSO_PROTOCOLS)[number];
export type SsoProvider = (typeof SSO_PROVIDERS)[number];
export const MFA_POLICIES = ['ask', 'trust-idp'] as const;
export type MfaPolicy = (typeof MFA_POLICIES)[number];

/**
 * A SAML 2.0 identity provider (services/sso/saml.ts): its entity ID, the
 * single sign-on address (HTTP-Redirect binding) and the signing
 * certificates trusted for it. Up to SAML_MAX_CERTS at once, so a rotation
 * adds the new one before the old one is removed (no sign-in outage).
 */
export interface ISamlIdp {
  entityId: string;
  ssoUrl: string;
  certs: string[];
  /** Where the IdP metadata was read from, when it came from an address (Refresh reads it again). */
  metadataUrl?: string | null;
  metadataAt?: Date | null;
}

export interface ISsoConnection extends Document {
  workspaceId: Id;
  /** oidc (default, rows from before SAML) or saml. */
  protocol: SsoProtocol;
  provider: SsoProvider;
  /** OIDC: the issuer. SAML: the IdP entity ID (the same as saml.entityId). */
  issuer: string;
  /** OIDC only. */
  clientId?: string;
  /** OIDC only. Sealed; select: false. */
  clientSecret?: string;
  saml?: ISamlIdp | null;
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
  protocol: { type: String, enum: SSO_PROTOCOLS, default: 'oidc' },
  provider: { type: String, enum: SSO_PROVIDERS, required: true },
  issuer: { type: String, required: true, maxlength: 1024 },
  clientId: { type: String, maxlength: 300 },
  clientSecret: { type: String, select: false },
  saml: {
    type: new Schema<ISamlIdp>({
      entityId: { type: String, required: true, maxlength: 1024 },
      ssoUrl: { type: String, required: true, maxlength: 2048 },
      certs: { type: [String], default: [] },
      metadataUrl: { type: String, default: null, maxlength: 2048 },
      metadataAt: { type: Date, default: null },
    }, { _id: false }),
    default: null,
  },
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
  /** Periodic re-checks in a row that did not prove it (utils/domainRecheckRules.ts); reset by a proof. */
  failedChecks?: number;
  /** When the current run of misses started (unverified only after MIN_FAILING_MS). */
  firstFailedAt?: Date | null;
  /** The last periodic re-check attempt, whatever its outcome (orders the re-check queue). */
  lastAttemptAt?: Date | null;
  /** The last time the re-check proved it (or the start of a legacy row's window); 7 days without one unverifies. */
  lastProvedAt?: Date | null;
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
  failedChecks: { type: Number, default: 0 },
  firstFailedAt: { type: Date, default: null },
  lastAttemptAt: { type: Date, default: null },
  lastProvedAt: { type: Date, default: null },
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
  issuer: { type: String, required: true, maxlength: 1100 },
  sub: { type: String, required: true, maxlength: 255 },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  email: { type: String, maxlength: 320 },
  linkedAt: { type: Date, default: Date.now },
  lastAt: { type: Date, default: Date.now },
}, { versionKey: false });

IdentitySchema.index({ issuer: 1, sub: 1 }, { unique: true });

export interface ISsoAttempt extends Document {
  /** OIDC: sha256(state). SAML: sha256 of the one-time hand-off code once the ACS verified the response. */
  stateHash: string;
  bindHash: string;
  workspaceId: Id;
  purpose: 'signin' | 'test';
  protocol: SsoProtocol;
  /** OIDC, sealed: the nonce and the PKCE verifier. */
  nonceSealed?: string;
  verifierSealed?: string;
  /** SAML: the AuthnRequest ID the response must answer (InResponseTo). */
  requestId?: string | null;
  /** SAML: sent (waiting for the ACS), acs (being checked), verified (hand-off code issued). */
  stage?: 'sent' | 'acs' | 'verified' | null;
  /** SAML, sealed: the verified person {sub, email, name, mfa}, read once by the callback. */
  resultSealed?: string | null;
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
  protocol: { type: String, enum: SSO_PROTOCOLS, default: 'oidc' },
  nonceSealed: { type: String },
  verifierSealed: { type: String },
  requestId: { type: String, default: null },
  stage: { type: String, enum: ['sent', 'acs', 'verified', null], default: null },
  resultSealed: { type: String, default: null },
  redirectUri: { type: String, required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  redirect: { type: String, default: null },
  remember: { type: Boolean, default: true },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });

AttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
AttemptSchema.index({ bindHash: 1 });

export const SsoConnection = mongoose.model<ISsoConnection>('SsoConnection', ConnectionSchema);
export const SsoDomain = mongoose.model<ISsoDomain>('SsoDomain', DomainSchema);
export const SsoIdentity = mongoose.model<ISsoIdentity>('SsoIdentity', IdentitySchema);
export const SsoAttempt = mongoose.model<ISsoAttempt>('SsoAttempt', AttemptSchema);
