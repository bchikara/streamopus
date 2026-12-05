import mongoose, { Schema, Document } from 'mongoose';
import type { PackManifest } from '../utils/packManifest';
import type { ScanWarning } from '../utils/packScan';
import type { PackFileKind } from '../utils/packFiles';

/**
 * Imported show packs (docs/THEME_PACKS.md 3.3 and 5): private to the
 * workspace that imported them, never listed elsewhere. One `ShowPack` per
 * workspace and pack id; each import is a `ShowPackVersion`. A re-import makes
 * a new version beside the old one, and a setup keeps the version it uses (its
 * theme layers name that version's `key`) until someone updates it.
 *
 * `key` is the version's address on the pack origin (32 hex, random): the
 * stream renderer has no account, so the address itself lets it load the
 * files, like the overlay link's secret. It grants reading that version's
 * files only, and stops working at once when the pack or version is turned
 * off, deleted or blocked. Files live in storage at `packs/<workspaceId>/<sha256>`.
 */

export type PackStatus = 'active' | 'disabled';
/** `imported`: a .cuepack or theme folder (may run sandboxed code); `built`: made in Cue's theme builder, code-free (utils/packBuild.ts). */
export type PackKind = 'imported' | 'built';

export interface IShowPack extends Document {
  workspaceId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  slug: string;
  name: string;
  status: PackStatus;
  disabledBy?: mongoose.Types.ObjectId;
  disabledAt?: Date;
  latestSeq: number;
  kind: PackKind;
  /** Built packs: the setup it was last saved from, so the builder offers "new version" there (never exported). */
  sourceSetupId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ShowPackSchema = new Schema<IShowPack>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  slug: { type: String, required: true, maxlength: 48 },
  name: { type: String, required: true, maxlength: 60 },
  status: { type: String, enum: ['active', 'disabled'], default: 'active' },
  disabledBy: { type: Schema.Types.ObjectId, ref: 'User' },
  disabledAt: Date,
  latestSeq: { type: Number, default: 0 },
  kind: { type: String, enum: ['imported', 'built'], default: 'imported' },
  sourceSetupId: { type: Schema.Types.ObjectId, ref: 'Setup' },
}, { timestamps: true });
ShowPackSchema.index({ workspaceId: 1, slug: 1 }, { unique: true });

export interface PackFileRow { path: string; kind: PackFileKind; mime: string; bytes: number; sha256: string }
export interface PackScanResult { warnings: ScanWarning[]; dropped: string[]; counts: Record<PackFileKind, number>; bytes: number; files: number; webgl: boolean }

export interface IShowPackVersion extends Document {
  packId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  seq: number;
  version: string;
  key: string;
  /** pending: scanned, waiting for "Add to my themes" (removed after an hour if never added). */
  status: 'pending' | 'active' | 'disabled';
  manifest: PackManifest;
  files: PackFileRow[];
  archiveSha256: string;
  scan: PackScanResult;
  pendingUntil?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ShowPackVersionSchema = new Schema<IShowPackVersion>({
  packId: { type: Schema.Types.ObjectId, ref: 'ShowPack', required: true, index: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  seq: { type: Number, required: true },
  version: { type: String, required: true, maxlength: 20 },
  key: { type: String, required: true, unique: true, match: /^[0-9a-f]{32}$/ },
  status: { type: String, enum: ['pending', 'active', 'disabled'], default: 'pending' },
  manifest: { type: Schema.Types.Mixed, required: true },
  files: { type: [new Schema({ path: String, kind: String, mime: String, bytes: Number, sha256: String }, { _id: false })], default: [] },
  archiveSha256: { type: String, required: true, index: true },
  scan: { type: Schema.Types.Mixed, required: true },
  pendingUntil: Date,
  // Keep empty objects in the manifest (tokens, copy, fallback): the runtime shim reads them as they are.
}, { timestamps: true, minimize: false });
ShowPackVersionSchema.index({ pendingUntil: 1 }, { expireAfterSeconds: 0 });
ShowPackVersionSchema.index({ packId: 1, seq: 1 }, { unique: true });
/**
 * One added version per number (docs/THEME_PACKS.md 15 and 17): two "Add to my
 * themes" presses on two scans of one version cannot both land. Pending scans
 * share numbers, so only added rows are unique.
 */
export const ONE_ACTIVE_VERSION_INDEX = 'one_active_version';
ShowPackVersionSchema.index({ packId: 1, version: 1 }, { unique: true, name: ONE_ACTIVE_VERSION_INDEX, partialFilterExpression: { status: 'active' } });

/** Cue staff turned off a pack everywhere by its archive or file hash (takedown). */
export interface IPackBlock extends Document { sha256: string; reason: string; by: mongoose.Types.ObjectId; createdAt: Date }
const PackBlockSchema = new Schema<IPackBlock>({
  sha256: { type: String, required: true, unique: true, match: /^[0-9a-f]{64}$/ },
  reason: { type: String, maxlength: 200, default: '' },
  by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

/**
 * A workspace takedown that outlives the pack (security review 2026-12-03): when an
 * owner or admin turns a pack off, its id and every archive hash it was imported
 * from are kept here, so removing the pack and importing the same content again
 * does not get around the takedown. Only an owner or admin clears it (turning the
 * pack back on, or clearing the takedown after the pack is gone).
 */
export interface IPackTakedown extends Document { workspaceId: mongoose.Types.ObjectId; slug: string; name: string; archiveHashes: string[]; by: mongoose.Types.ObjectId; createdAt: Date }
const PackTakedownSchema = new Schema<IPackTakedown>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
  slug: { type: String, required: true, maxlength: 48 },
  name: { type: String, maxlength: 60, default: '' },
  archiveHashes: { type: [String], default: [] },
  by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });
PackTakedownSchema.index({ workspaceId: 1, slug: 1 }, { unique: true });
PackTakedownSchema.index({ workspaceId: 1, archiveHashes: 1 });

export const ShowPack = mongoose.model<IShowPack>('ShowPack', ShowPackSchema);
export const ShowPackVersion = mongoose.model<IShowPackVersion>('ShowPackVersion', ShowPackVersionSchema);
export const PackBlock = mongoose.model<IPackBlock>('PackBlock', PackBlockSchema);
export const PackTakedown = mongoose.model<IPackTakedown>('PackTakedown', PackTakedownSchema);
