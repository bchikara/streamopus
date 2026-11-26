import mongoose, { Document, Schema } from 'mongoose';
import { defaultScenes, type Scene } from '../utils/sceneSchema';

/**
 * A setup: a reusable go-live kit (the OBS profile idea from
 * docs/APP_STRUCTURE_RESEARCH.md). Where the stream goes and at what quality.
 * Stream keys are stored encrypted (utils/secretBox) and only the last four
 * characters are ever listed.
 */

export const PLATFORMS = ['youtube', 'twitch', 'facebook', 'linkedin', 'kick', 'tiktok', 'instagram', 'rumble', 'trovo', 'dlive', 'custom'] as const;
export type Platform = (typeof PLATFORMS)[number];

export interface ISetupDestination {
  platform: Platform;
  label?: string;
  rtmpUrl: string;
  keyCipher: string;
  keyLast4: string;
  /** Which canvas this destination gets: the 16:9 stream or the 9:16 one. */
  format?: 'landscape' | 'portrait' | 'square';
}

/** TikTok and Instagram take vertical video; everyone else starts landscape. */
export const defaultFormat = (platform: string): 'landscape' | 'portrait' => (platform === 'tiktok' || platform === 'instagram' ? 'portrait' : 'landscape');

export interface ISetup extends Document {
  userId: mongoose.Types.ObjectId;
  /** The team workspace it is in; absent: its maker's personal workspace. */
  workspaceId?: mongoose.Types.ObjectId;
  name: string;
  isDefault: boolean;
  quality: '720p' | '1080p';
  destinations: ISetupDestination[];
  /** Scenes made of layers (utils/sceneSchema). Always at least one. */
  scenes: Scene[];
  /** Goes up on every scenes save; an editor saving from an older one is refused, so a stale tab never overwrites newer work. */
  scenesRev: number;
  /** The brand kit its scenes are drawn with (models/Brand); none = Cue's default look. */
  brandId?: mongoose.Types.ObjectId;
  lastUsedAt?: Date;
  /** Overlay link (OBS browser source, services/overlayLink.ts): SHA-256 of the secret for lookup, the secret sealed so its owner can copy it again, and when it was made. */
  overlayHash?: string;
  overlayCipher?: string;
  overlayAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const DestinationSchema = new Schema<ISetupDestination>({
  platform: { type: String, enum: PLATFORMS, required: true },
  label: { type: String, trim: true, maxlength: 60 },
  rtmpUrl: { type: String, required: true, trim: true, maxlength: 300 },
  keyCipher: { type: String, required: true },
  keyLast4: { type: String, required: true },
  format: { type: String, enum: ['landscape', 'portrait', 'square'] },
});

const SetupSchema = new Schema<ISetup>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', index: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  isDefault: { type: Boolean, default: false },
  quality: { type: String, enum: ['720p', '1080p'], default: '1080p' },
  destinations: { type: [DestinationSchema], default: [] },
  scenes: { type: Schema.Types.Mixed, default: defaultScenes },
  scenesRev: { type: Number, default: 0 },
  brandId: { type: Schema.Types.ObjectId, ref: 'Brand' },
  lastUsedAt: { type: Date },
  overlayHash: { type: String },
  overlayCipher: { type: String },
  overlayAt: { type: Date },
}, { timestamps: true });

SetupSchema.index({ overlayHash: 1 }, { unique: true, sparse: true });

export default mongoose.model<ISetup>('Setup', SetupSchema);
