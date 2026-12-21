import mongoose, { Document, Schema } from 'mongoose';

/**
 * A review link for a take or a finished export of an edit
 * (services/review/shares.ts). Anyone holding it can watch; with access
 * 'comment' they can also leave comments by typing just a name. Only the
 * token's hash is used for lookup (`tokenHash`); `sealed` lets the owner copy
 * the link again. Revoking stops it at once. `purgeAt` (TTL) drops the row 30
 * days after it was revoked or expired; comments stay with the take or edit.
 *
 * Note: Project.shareLink (a string on the show) predates this and is unused;
 * review links live here, per take or export.
 */

export const SHARE_KINDS = ['take', 'export'] as const;
export type ShareKind = (typeof SHARE_KINDS)[number];

export interface IShareMember { userId: mongoose.Types.ObjectId; name: string; at: Date }

export interface IShareLink extends Document {
  ownerId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  recordingId: mongoose.Types.ObjectId;
  kind: ShareKind;
  editId?: mongoose.Types.ObjectId;
  exportId?: mongoose.Types.ObjectId;
  tokenHash: string;
  sealed: string;
  access: 'comment' | 'view';
  expiresAt?: Date;
  revokedAt?: Date;
  /** Set while what it shows is in the Trash (services/trash/links.ts); the link answers 410 until a restore lifts it. */
  suspendedAt?: Date;
  purgeAt?: Date;
  /** Signed-in people (real accounts) who opened it: they can be @mentioned and are notified. */
  members: IShareMember[];
  opens: number;
  lastOpenedAt?: Date;
  /** Optional password (collab-link-password): bcrypt hash only; `passVer` grows on every change so old passes stop. */
  passHash?: string;
  passVer?: number;
  /** Reviewers may download the file (collab-link-download-toggle). Off for new links; absent on older links = off (they never had a download button). */
  allowDownload?: boolean;
  /** Export link that follows its edit's newest export, older ones selectable (collab-link-version-stack, services/review/versionStack.ts). Opt-in when the link is made (off by default; absent = off): an unstacked link shows only its one export, and `?v=` for any other export is a 404. Review-preview links never stack. */
  stack?: boolean;
  /**
   * Exports the owner attached to an UNSTACKED link ("Add to this link", POST /api/shares/:id/versions):
   * besides its own export, `?v=` may name only these. Same edit and owner, finished; at most MAX_VERSIONS.
   */
  versionIds?: mongoose.Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

export const MAX_LINKS_PER_TARGET = 20;
export const MAX_MEMBERS = 50;

const ShareLinkSchema = new Schema<IShareLink>({
  ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
  recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true },
  kind: { type: String, enum: SHARE_KINDS, required: true },
  editId: { type: Schema.Types.ObjectId, ref: 'Edit' },
  exportId: { type: Schema.Types.ObjectId, ref: 'Export' },
  tokenHash: { type: String, required: true, unique: true },
  sealed: { type: String, required: true },
  access: { type: String, enum: ['comment', 'view'], default: 'comment' },
  expiresAt: { type: Date },
  revokedAt: { type: Date },
  suspendedAt: { type: Date },
  purgeAt: { type: Date },
  members: [{
    _id: false,
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, maxlength: 80 },
    at: { type: Date, default: Date.now },
  }],
  opens: { type: Number, default: 0 },
  lastOpenedAt: { type: Date },
  passHash: { type: String, maxlength: 100 },
  passVer: { type: Number, default: 0 },
  allowDownload: { type: Boolean },
  stack: { type: Boolean },
  versionIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Export' }], default: undefined },
}, { timestamps: true });

ShareLinkSchema.index({ ownerId: 1, recordingId: 1 });
ShareLinkSchema.index({ exportId: 1 });
ShareLinkSchema.index({ editId: 1 });
ShareLinkSchema.index({ 'members.userId': 1 });
ShareLinkSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const ShareLink = mongoose.model<IShareLink>('ShareLink', ShareLinkSchema);
