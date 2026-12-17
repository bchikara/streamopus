import mongoose, { Document, Schema } from 'mongoose';

/**
 * SCIM 2.0 provisioning (adv-sso; services/scim/, rules utils/scimRules.ts).
 *
 * - ScimToken: one bearer token per team workspace. Only its SHA-256, its
 *   first characters (to recognise it) and who made it are kept; the token is
 *   shown once. Rotating replaces the row, so the old token stops at once.
 * - ScimUser: a person the workspace's identity provider provisioned. The
 *   SCIM `id` is this row's _id (never the Cue account id). `active` false =
 *   deactivated by the IdP: out of the workspace, signed out everywhere, and
 *   refused sign-in while the workspace still holds their verified domain.
 *   `role` is what they come back as. `deletedAt`: DELETE /Users/:id (gone
 *   for SCIM, still refused sign-in like a deactivation).
 */

type Id = mongoose.Types.ObjectId;

export interface IScimToken extends Document {
  workspaceId: Id;
  hash: string;
  prefix: string;
  createdBy: Id;
  createdAt: Date;
  lastUsedAt?: Date | null;
}

const TokenSchema = new Schema<IScimToken>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, unique: true },
  hash: { type: String, required: true, unique: true },
  prefix: { type: String, required: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  lastUsedAt: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });

export const SCIM_ROLES = ['admin', 'editor', 'viewer'] as const;
export type ScimRole = (typeof SCIM_ROLES)[number];

export interface IScimUser extends Document {
  workspaceId: Id;
  userId: Id;
  externalId?: string | null;
  active: boolean;
  role: ScimRole;
  /** The role came from a SCIM group (PATCH /Groups); otherwise the connection's default. */
  roleFromGroup: boolean;
  givenName?: string;
  familyName?: string;
  deletedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IScimUser>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  externalId: { type: String, default: null, maxlength: 255 },
  active: { type: Boolean, default: true },
  role: { type: String, enum: SCIM_ROLES, default: 'viewer' },
  roleFromGroup: { type: Boolean, default: false },
  givenName: { type: String, maxlength: 80 },
  familyName: { type: String, maxlength: 80 },
  deletedAt: { type: Date, default: null },
}, { timestamps: true });

UserSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });
UserSchema.index({ workspaceId: 1, externalId: 1 });

export const ScimToken = mongoose.model<IScimToken>('ScimToken', TokenSchema);
export const ScimUser = mongoose.model<IScimUser>('ScimUser', UserSchema);
