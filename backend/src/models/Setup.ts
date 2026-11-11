import mongoose, { Document, Schema } from 'mongoose';

/**
 * A setup: a reusable go-live kit (the OBS profile idea from
 * docs/APP_STRUCTURE_RESEARCH.md). Where the stream goes and at what quality.
 * Stream keys are stored encrypted (utils/secretBox) and only the last four
 * characters are ever listed.
 */

export const PLATFORMS = ['youtube', 'twitch', 'facebook', 'linkedin', 'kick', 'tiktok', 'instagram', 'custom'] as const;
export type Platform = (typeof PLATFORMS)[number];

export interface ISetupDestination {
  platform: Platform;
  label?: string;
  rtmpUrl: string;
  keyCipher: string;
  keyLast4: string;
}

export interface ISetup extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  isDefault: boolean;
  quality: '720p' | '1080p';
  destinations: ISetupDestination[];
  lastUsedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const DestinationSchema = new Schema<ISetupDestination>({
  platform: { type: String, enum: PLATFORMS, required: true },
  label: { type: String, trim: true, maxlength: 60 },
  rtmpUrl: { type: String, required: true, trim: true, maxlength: 300 },
  keyCipher: { type: String, required: true },
  keyLast4: { type: String, required: true },
});

const SetupSchema = new Schema<ISetup>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  isDefault: { type: Boolean, default: false },
  quality: { type: String, enum: ['720p', '1080p'], default: '1080p' },
  destinations: { type: [DestinationSchema], default: [] },
  lastUsedAt: { type: Date },
}, { timestamps: true });

export default mongoose.model<ISetup>('Setup', SetupSchema);
