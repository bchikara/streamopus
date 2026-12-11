import mongoose, { Document, Schema } from 'mongoose';

/**
 * A kept copy of a setup (its scenes, name, quality and brand kit, never its
 * stream keys), a scheduled post's words and time, or a webinar's
 * registration page (collab-versions; services/docVersions.ts). Figma and
 * Google Docs pattern: automatic versions as you work, named ones on
 * request, and restoring adds a new version instead of overwriting, so
 * nothing in the history is ever lost by a restore. `summary` says what
 * changed from the version before it. Automatic ones thin with age and go
 * after the plan's versionDays; named ones stay until deleted (at most the
 * plan's namedVersions per document). Deleted with their document, its
 * workspace and its maker's account.
 */

export type DocVersionKind = 'setup' | 'post' | 'webinar-page';

export interface IDocVersion extends Document {
  kind: DocVersionKind;
  docId: mongoose.Types.ObjectId;
  workspaceId?: mongoose.Types.ObjectId;
  /** Who made the change kept here. */
  authorId: mongoose.Types.ObjectId;
  /** 1, 2, 3... per document, in the order kept ("Version 3"). */
  seq: number;
  name: string;
  auto: boolean;
  /** 'original': the document as it was before its first change; 'restored': made by restoring `restoredFrom`. */
  note?: 'original' | 'restored';
  restoredFrom?: number;
  snapshot: unknown;
  hash: string;
  summary: string[];
  createdAt: Date;
  updatedAt: Date;
}

const DocVersionSchema = new Schema<IDocVersion>({
  kind: { type: String, enum: ['setup', 'post', 'webinar-page'], required: true },
  docId: { type: Schema.Types.ObjectId, required: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', index: true },
  authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  seq: { type: Number, required: true },
  name: { type: String, default: '', maxlength: 120 },
  auto: { type: Boolean, default: true },
  note: { type: String, enum: ['original', 'restored'] },
  restoredFrom: { type: Number },
  snapshot: { type: Schema.Types.Mixed, required: true },
  hash: { type: String, required: true },
  summary: { type: [String], default: [] },
}, { timestamps: true, minimize: false });

// One number per document: two saves racing for the same number cannot both win (services/docVersions.ts retries).
DocVersionSchema.index({ kind: 1, docId: 1, seq: -1 }, { unique: true });

export const DocVersion = mongoose.model<IDocVersion>('DocVersion', DocVersionSchema);
