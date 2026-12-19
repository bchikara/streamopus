import mongoose, { Document, Schema } from 'mongoose';
import { defaultScenes, type Scene } from '../utils/sceneSchema';
import { PRESET_IDS, type PresetId } from '../utils/streamPresets';

/**
 * A setup: a reusable go-live kit (the OBS profile idea from
 * docs/APP_STRUCTURE_RESEARCH.md). Where the stream goes and at what quality.
 * Stream keys are stored encrypted (utils/secretBox) and only the last four
 * characters are ever listed. A destination can instead name a connected
 * account (`accountId`, a SocialAccount): Cue signs in and gets the address
 * and key itself at go-live (services/social/liveConnect.ts), so it stores
 * no key, only that platform's go-live settings.
 */

export const PLATFORMS = ['youtube', 'twitch', 'facebook', 'linkedin', 'kick', 'tiktok', 'instagram', 'rumble', 'trovo', 'dlive', 'x', 'custom'] as const;
export type Platform = (typeof PLATFORMS)[number];

/** Go-live settings of a signed-in destination. Title and description are per show (the Go live dialog). */
export interface IDestinationLive {
  /** YouTube: who can watch. */
  privacy?: 'public' | 'unlisted' | 'private';
  /** YouTube: the audience declaration YouTube asks every broadcast for. */
  madeForKids?: boolean;
  /** Twitch: the category (game) id and its name to show. */
  categoryId?: string;
  categoryName?: string;
  /** YouTube: the reusable liveStream Cue made on the channel, so its address stays the same. */
  ytStreamId?: string;
}

export interface ISetupDestination {
  platform: Platform;
  label?: string;
  /** Empty for a signed-in destination (accountId). */
  rtmpUrl: string;
  keyCipher: string;
  keyLast4: string;
  /** A connected account (models/SocialAccount.ts) to go live with by signing in, instead of a stream key. */
  accountId?: mongoose.Types.ObjectId;
  live?: IDestinationLive;
  /** Which canvas this destination gets: the 16:9 stream or the 9:16 one. */
  format?: 'landscape' | 'portrait' | 'square';
  /** Encoder preset (utils/streamPresets.ts); absent = 'auto', the platform's recommended settings. */
  preset?: PresetId;
  /** Stream delay in seconds, 1-120 (services/streamDelay); absent = no delay. */
  delaySec?: number;
  /** The platform's backup server (YouTube): 'failover' (absent), 'both' or 'off' (utils/streamHealth/backup.ts). */
  backupMode?: 'both' | 'off';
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
  /** Saved Show panel banners (utils/showBanners.ts), validated before every write. */
  banners?: Array<{ title: string; subtitle: string }>;
  /** "Keep music out of recordings and clips"; unset: on when it streams to Twitch or YouTube (utils/musicFilter.ts musicKeptOut). */
  musicOut?: boolean;
  lastUsedAt?: Date;
  /** Overlay link (OBS browser source, services/overlayLink.ts): SHA-256 of the secret for lookup, the secret sealed so its owner can copy it again, and when it was made. */
  overlayHash?: string;
  overlayCipher?: string;
  overlayAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

/** A pasted-key destination needs its address and key; a signed-in one gets them at go-live. */
function needsKey(this: ISetupDestination): boolean { return !this.accountId; }

const DestinationSchema = new Schema<ISetupDestination>({
  platform: { type: String, enum: PLATFORMS, required: true },
  label: { type: String, trim: true, maxlength: 60 },
  rtmpUrl: { type: String, required: needsKey, trim: true, maxlength: 300 },
  keyCipher: { type: String, required: needsKey },
  keyLast4: { type: String, required: needsKey },
  accountId: { type: Schema.Types.ObjectId, ref: 'SocialAccount' },
  live: {
    privacy: { type: String, enum: ['public', 'unlisted', 'private'] },
    madeForKids: { type: Boolean },
    categoryId: { type: String, maxlength: 40 },
    categoryName: { type: String, maxlength: 140 },
    ytStreamId: { type: String, maxlength: 80 },
  },
  format: { type: String, enum: ['landscape', 'portrait', 'square'] },
  preset: { type: String, enum: PRESET_IDS },
  delaySec: { type: Number, min: 1, max: 120 },
  backupMode: { type: String, enum: ['both', 'off'] },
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
  banners: { type: [{ _id: false, title: { type: String, maxlength: 80 }, subtitle: { type: String, maxlength: 120, default: '' } }], default: undefined },
  musicOut: { type: Boolean },
  lastUsedAt: { type: Date },
  overlayHash: { type: String },
  overlayCipher: { type: String },
  overlayAt: { type: Date },
}, { timestamps: true });

SetupSchema.index({ overlayHash: 1 }, { unique: true, sparse: true });

export default mongoose.model<ISetup>('Setup', SetupSchema);
