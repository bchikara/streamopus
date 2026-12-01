import mongoose, { Document, Schema } from 'mongoose';

/**
 * An enhanced copy of a take's sound (services/audioEnhance/, tracker
 * `ai-audio-enhance`): one row per take and loudness target. Three stored
 * files under uploads/audio-enhance/<recordingId>/: the lossless master
 * (FLAC, mono 48 kHz, all voices mixed, at the target) for download, and two
 * AAC previews (after, and before = the originals mixed at the same target)
 * for the A/B on the session page. The original tracks are never changed.
 *
 * The row belongs to the files it was made from and the engine and provider
 * that made it (`signature`); when any of them changes it is made again. It
 * is also the lock between workers (`beatAt` shows the maker is alive).
 */

export type AudioEnhanceStatus = 'queued' | 'preparing' | 'ready' | 'error';
export type AudioEnhanceTarget = 'podcast' | 'video';

export interface IEnhanceLoudness { lufs: number; truePeak: number; speakers: Array<{ trackId: string; name: string; lufs: number }> }

export interface IAudioEnhance extends Document {
  /** So deleting a recording removes its enhanced copies (services/recordingPurge.ts). */
  recordingId: mongoose.Types.ObjectId;
  /** Who asked for it (the take's owner or a team editor). */
  userId: mongoose.Types.ObjectId;
  target: AudioEnhanceTarget;
  /** `local` (ffmpeg on this server) or a hosted id (services/aiProviders, ENHANCE_PROVIDER). */
  provider: string;
  signature: string;
  status: AudioEnhanceStatus;
  /** 0..1 while preparing. */
  progress: number;
  masterKey?: string;
  afterKey?: string;
  beforeKey?: string;
  durationSec?: number;
  sizeBytes?: number;
  measured?: { before: IEnhanceLoudness; after: IEnhanceLoudness };
  beatAt: Date;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const LoudnessSchema = new Schema<IEnhanceLoudness>({
  lufs: Number,
  truePeak: Number,
  speakers: [{ _id: false, trackId: String, name: String, lufs: Number }],
}, { _id: false });

const AudioEnhanceSchema = new Schema<IAudioEnhance>(
  {
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    target: { type: String, enum: ['podcast', 'video'], required: true },
    provider: { type: String, required: true },
    signature: { type: String, required: true },
    status: { type: String, enum: ['queued', 'preparing', 'ready', 'error'], required: true },
    progress: { type: Number, default: 0 },
    masterKey: { type: String },
    afterKey: { type: String },
    beforeKey: { type: String },
    durationSec: { type: Number },
    sizeBytes: { type: Number },
    measured: { before: LoudnessSchema, after: LoudnessSchema },
    beatAt: { type: Date, required: true },
    error: { type: String },
  },
  { timestamps: true, collection: 'audioenhances' },
);
AudioEnhanceSchema.index({ recordingId: 1, target: 1 }, { unique: true });

export const AudioEnhance = mongoose.model<IAudioEnhance>('AudioEnhance', AudioEnhanceSchema);
export default AudioEnhance;
