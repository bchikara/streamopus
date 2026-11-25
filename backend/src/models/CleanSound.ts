import mongoose, { Document, Schema } from 'mongoose';

/**
 * The cleaned copy of one person's sound track (services/cleanSound/): made
 * once per track and strength, then played by the editor's preview and read
 * by every export, so what is heard while editing is what the file gets.
 * Two stored files: lossless FLAC for exports and a small AAC copy for the
 * preview. The row is also the lock that keeps two workers from making the
 * same copy at once (`beatAt` shows the maker is alive).
 *
 * A copy belongs to the file it was made from (`sourceKey`) and to the
 * processing it was made with (`engine`): when either changes it is made again.
 */

export type CleanSoundStatus = 'queued' | 'preparing' | 'ready' | 'error';
/**
 * Noise removal: `light` (40) and `strong` (80) keep their old names, every other amount is `a<amount>`.
 * Studio sound (the fuller chain, services/cleanSound/studio.ts): `s<amount>`.
 */
export type CleanStrength = 'light' | 'strong' | `a${number}` | `s${number}`;

export interface ICleanSound extends Document {
  trackId: mongoose.Types.ObjectId;
  /** So deleting a recording removes its cleaned copies (services/recordingPurge.ts). */
  recordingId: mongoose.Types.ObjectId;
  strength: CleanStrength;
  engine: string;
  sourceKey: string;
  status: CleanSoundStatus;
  /** 0..1 while preparing. */
  progress: number;
  /** FLAC, 48 kHz mono, lined up with the take (sample 0 = the take's start). */
  key?: string;
  /** AAC in MP4 for the preview, same timing. */
  previewKey?: string;
  durationSec?: number;
  /** What the cleaned voice measured before its level was set, and the gain that was applied (dB). */
  measured?: { lufs: number; truePeak: number; gainDb: number };
  beatAt: Date;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const CleanSoundSchema = new Schema<ICleanSound>(
  {
    trackId: { type: Schema.Types.ObjectId, ref: 'Track', required: true },
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true, index: true },
    strength: { type: String, match: /^(light|strong|[as]\d{2,3})$/, required: true },
    engine: { type: String, required: true },
    sourceKey: { type: String, required: true },
    status: { type: String, enum: ['queued', 'preparing', 'ready', 'error'], required: true },
    progress: { type: Number, default: 0 },
    key: { type: String },
    previewKey: { type: String },
    durationSec: { type: Number },
    measured: { lufs: Number, truePeak: Number, gainDb: Number },
    beatAt: { type: Date, required: true },
    error: { type: String },
  },
  { timestamps: true, collection: 'cleansounds' },
);
CleanSoundSchema.index({ trackId: 1, strength: 1 }, { unique: true });

export const CleanSound = mongoose.model<ICleanSound>('CleanSound', CleanSoundSchema);
export default CleanSound;
