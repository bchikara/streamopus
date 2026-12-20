import mongoose, { Document, Schema } from 'mongoose';
import { API_SCOPES, type KeyKind, type KeyRole } from '../utils/apiKeyRules';

/**
 * A public API key (utils/apiKeyRules.ts). Only the SHA-256 of the key and a
 * short prefix + last four are stored; the key itself is shown once. Each key
 * carries its workspace and acts for its maker, never with more than the
 * maker's current role there. Revoked or expired keys are kept for 90 days
 * (the list shows them, `purgeAt` TTL), then removed. Last use: the time and
 * the country the edge reported, no address.
 */

export interface IApiKey extends Document {
  workspaceId: mongoose.Types.ObjectId;
  createdBy: mongoose.Types.ObjectId;
  kind: KeyKind;
  name: string;
  hash: string;
  prefix: string;
  last4: string;
  scopes: string[];
  role: KeyRole;
  expiresAt?: Date | null;
  revokedAt?: Date | null;
  revokedBy?: mongoose.Types.ObjectId;
  lastUsedAt?: Date | null;
  lastUsedCountry?: string | null;
  purgeAt?: Date | null;
  /** Made while the maker had a live SSO sign-in (services/sso/apiKeyPolicy.ts): only such keys work under "Require SSO". */
  sso?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const ApiKeySchema = new Schema<IApiKey>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  kind: { type: String, enum: ['personal', 'workspace'], required: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  hash: { type: String, required: true, unique: true, select: false },
  prefix: { type: String, required: true },
  last4: { type: String, required: true },
  scopes: { type: [{ type: String, enum: [...API_SCOPES] }], required: true },
  role: { type: String, enum: ['viewer', 'editor'], required: true },
  expiresAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null },
  revokedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  lastUsedAt: { type: Date, default: null },
  lastUsedCountry: { type: String, default: null },
  purgeAt: { type: Date, default: null },
  sso: { type: Boolean },
}, { timestamps: true });

ApiKeySchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const ApiKey = mongoose.model<IApiKey>('ApiKey', ApiKeySchema);

/**
 * One Idempotency-Key a key sent with a POST, with the answer given, so a
 * retried request returns the same answer instead of acting twice (Stripe's
 * rule: 24 hours; the same key with a different request is refused).
 * `scope: 'user'` rows are the internal write routes' (middleware/idempotency.ts
 * internalIdempotency, used by the Ask Cue agent): `keyId` then holds the
 * person's user id and there is no workspace.
 */
export interface IApiIdempotency extends Document {
  keyId: mongoose.Types.ObjectId;
  scope?: 'key' | 'user';
  workspaceId?: mongoose.Types.ObjectId;
  idemKey: string;
  /** SHA-256 of method, path and body. */
  fingerprint: string;
  state: 'running' | 'done';
  status?: number;
  body?: string;
  expiresAt: Date;
  createdAt: Date;
}

const ApiIdempotencySchema = new Schema<IApiIdempotency>({
  keyId: { type: Schema.Types.ObjectId, ref: 'ApiKey', required: true },
  scope: { type: String, enum: ['key', 'user'], default: 'key' },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', index: true },
  idemKey: { type: String, required: true },
  fingerprint: { type: String, required: true },
  state: { type: String, enum: ['running', 'done'], required: true },
  status: { type: Number },
  body: { type: String },
  expiresAt: { type: Date, required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

ApiIdempotencySchema.index({ keyId: 1, idemKey: 1 }, { unique: true });
ApiIdempotencySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ApiIdempotency = mongoose.model<IApiIdempotency>('ApiIdempotency', ApiIdempotencySchema);
