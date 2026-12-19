import mongoose, { Document, Schema } from 'mongoose';

/**
 * The asset library (services/assets/): one row per reusable file a person uploaded anywhere in Cue (scene
 * pictures and videos, brand logos, slideshow pages, scene sounds, the editor's sounds, studio backgrounds).
 * The file itself stays where its upload put it; `src` is the address the rest of the app stores (for example
 * /api/setups/assets/<file>), so a library row never changes what a scene or edit refers to. `copies` are the
 * other addresses of the same asset made when it was used somewhere that needs its own copy (an editor sound
 * kept private, a background turned into a scene picture); usage is counted across all of them.
 *
 * Owned by `userId` today. Every read and write goes through services/assets/owner.ts so the owner can become a
 * workspace later without touching the queries.
 */

/** `model`: a 3D source's .glb (services/modelAssets.ts), counted in storage but not listed in the library. */
export const ASSET_KINDS = ['image', 'video', 'sound', 'model'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
export const ASSET_SOURCES = ['library', 'scene', 'editor', 'background', 'found'] as const;
export type AssetSource = (typeof ASSET_SOURCES)[number];

export interface IAsset extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  kind: AssetKind;
  src: string;
  copies: string[];
  mime: string;
  sizeBytes: number;
  folderId: mongoose.Types.ObjectId | null;
  tags: string[];
  source: AssetSource;
  /** The editor's own row for this sound (models/SoundFile.ts), when it has one. */
  soundId?: mongoose.Types.ObjectId;
  /** The studio background row (models/Background.ts), when it came from there. */
  backgroundId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const AssetSchema = new Schema<IAsset>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    kind: { type: String, enum: ASSET_KINDS, required: true },
    src: { type: String, required: true },
    copies: { type: [String], default: [] },
    mime: { type: String, default: '' },
    sizeBytes: { type: Number, default: 0 },
    folderId: { type: Schema.Types.ObjectId, ref: 'AssetFolder', default: null },
    tags: { type: [String], default: [] },
    source: { type: String, enum: ASSET_SOURCES, default: 'library' },
    soundId: { type: Schema.Types.ObjectId, ref: 'SoundFile' },
    backgroundId: { type: Schema.Types.ObjectId, ref: 'Background' },
  },
  { timestamps: true },
);

AssetSchema.index({ userId: 1, src: 1 }, { unique: true });
AssetSchema.index({ userId: 1, createdAt: -1 });

export const Asset = mongoose.model<IAsset>('Asset', AssetSchema);

/** A folder of the asset library. `parentId` set means a subfolder; only one level of nesting. */
export interface IAssetFolder extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  parentId: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const AssetFolderSchema = new Schema<IAssetFolder>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    parentId: { type: Schema.Types.ObjectId, ref: 'AssetFolder', default: null },
  },
  { timestamps: true },
);

AssetFolderSchema.index({ userId: 1, parentId: 1 });

export const AssetFolder = mongoose.model<IAssetFolder>('AssetFolder', AssetFolderSchema);
