import mongoose, { Document, Schema } from 'mongoose';

/**
 * One "video from text with your avatar" (services/aiAvatar/): a script
 * spoken by the person's own avatar (AiAvatar) or a stock one, rendered by the
 * hosted avatar provider, then stored as a take in the chosen show
 * (`recordingId`, importTags.origin 'avatar', so the Library labels it
 * AI-generated) where it can be edited, exported and published.
 *
 * Idempotent: (userId, requestKey) is unique, so asking twice with the same
 * key returns the same row; the row is also the worker's lock (`beatAt`).
 */

export type AvatarVideoStatus = 'queued' | 'rendering' | 'ready' | 'failed';

export interface IAvatarVideo extends Document {
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  requestKey: string;
  title: string;
  avatar: { kind: 'own' | 'stock'; id: string; name: string };
  /** 'provider' = the avatar provider's own voice; 'cue' = Cue's AI voice (services/aiProviders TTS), sent as audio. */
  voice: { source: 'provider' | 'cue'; id: string };
  script: string;
  provider: string;
  providerVideoId?: string;
  /** Cue's AI voice audio sent to the provider (uploads/ai-avatars/<userId>/audio/<id>.*), deleted once the video is stored. */
  audioKey?: string;
  status: AvatarVideoStatus;
  progress: number;
  /** Minutes shown on the row: the reservation when asked, the real length once made, 0 when it failed. */
  minutes: number;
  /** The plan meter (models/AvatarUsage.ts): which month and how much this video reserved, and whether it was settled. */
  usageMonth?: string;
  reservedMinutes?: number;
  settled?: boolean;
  recordingId?: mongoose.Types.ObjectId;
  durationSec?: number;
  /** Poll turns taken (the queue gives up after a set number). */
  turns: number;
  beatAt: Date;
  /** Set while one worker downloads and stores the finished video (a claim, so it is stored once). */
  storingAt?: Date;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AvatarVideoSchema = new Schema<IAvatarVideo>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    requestKey: { type: String, required: true, maxlength: 80 },
    title: { type: String, required: true, maxlength: 200 },
    avatar: {
      kind: { type: String, enum: ['own', 'stock'], required: true },
      id: { type: String, required: true },
      name: { type: String, required: true },
    },
    voice: {
      source: { type: String, enum: ['provider', 'cue'], required: true },
      id: { type: String, required: true },
    },
    script: { type: String, required: true, maxlength: 5000 },
    provider: { type: String, required: true },
    providerVideoId: { type: String },
    audioKey: { type: String },
    status: { type: String, enum: ['queued', 'rendering', 'ready', 'failed'], required: true },
    progress: { type: Number, default: 0 },
    minutes: { type: Number, required: true, default: 0 },
    usageMonth: { type: String },
    reservedMinutes: { type: Number },
    settled: { type: Boolean },
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording' },
    durationSec: { type: Number },
    turns: { type: Number, default: 0 },
    beatAt: { type: Date, required: true },
    storingAt: { type: Date },
    error: { type: String },
  },
  { timestamps: true, collection: 'avatarvideos' },
);
AvatarVideoSchema.index({ userId: 1, requestKey: 1 }, { unique: true });
AvatarVideoSchema.index({ userId: 1, createdAt: -1 });

export const AvatarVideo = mongoose.model<IAvatarVideo>('AvatarVideo', AvatarVideoSchema);
export default AvatarVideo;
