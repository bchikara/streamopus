import mongoose, { Schema, Document } from 'mongoose';
import type { ResolvedBookends } from '../utils/bookendRules';
import { env } from '../config/env';
import { withTrash, type ITrashed } from './trash';
import { withTakedown, type ITakedown } from './takedown';

/**
 * Podcast hosting (services/podcast/): a show's public RSS feed, its
 * episodes (audio copied to a stable storage key at publish time, so
 * deleting the export never breaks the feed) and the download counts.
 *
 * `slug` is the random public id in every feed and enclosure address; the
 * database id is never shown outside the owner's own calls. `guid` is the
 * Podcasting 2.0 podcast:guid, fixed at creation so it survives a move.
 */

export const PODCAST_TYPES = ['episodic', 'serial'] as const;
export type PodcastType = (typeof PODCAST_TYPES)[number];

export const EMAIL_IN_FEED = ['always', 'temporary', 'hidden'] as const;
export type EmailInFeed = (typeof EMAIL_IN_FEED)[number];
export const DIRECTORY_STATUSES = ['not-submitted', 'submitted', 'live'] as const;
export type DirectoryStatus = (typeof DIRECTORY_STATUSES)[number];

/** Where the show stands in one podcast directory (services/podcast/directories.ts lists them). */
export interface IDirectoryEntry {
  id: string;
  status: DirectoryStatus;
  /** The show's public page in that directory, once live (host checked per directory). */
  url?: string;
  submittedAt?: Date;
  liveAt?: Date;
  updatedAt: Date;
}

export interface IPodcastFunding { url: string; text: string }
export interface IPodcastTxt { purpose?: string; value: string }

export interface IPodcast extends Document, ITakedown {
  userId: mongoose.Types.ObjectId;
  slug: string;
  guid: string;
  title: string;
  author: string;
  description: string;
  /** Storage key of the cover (JPG or PNG, square, 1400 to 3000 px). */
  coverKey?: string;
  coverType?: string;
  coverSize?: number;
  category: string;
  subcategory?: string;
  language: string;
  explicit: boolean;
  ownerName?: string;
  /** Only ever written into the feed's itunes:owner (Apple sends the verification code there); never in any other answer to the public. */
  ownerEmail?: string;
  type: PodcastType;
  website?: string;
  /** podcast:locked: other hosts may not import this feed without the owner. */
  locked: boolean;
  /**
   * Whether the owner email is in the feed: always (absent = always, as before),
   * hidden, or temporary until `emailUntil` (directories email a code there;
   * the feed stops showing it by itself after that, services/podcast/emailExposure.ts).
   */
  emailInFeed?: EmailInFeed;
  emailUntil?: Date;
  /** podcast:funding links (at most 4). */
  funding: IPodcastFunding[];
  /** podcast:txt entries, e.g. a directory's ownership token (at most 4). */
  txt: IPodcastTxt[];
  /** Colour model of the cover read from its bytes (rgb, gray, cmyk, palette, unknown). */
  coverColor?: string;
  /** Directory status and links, set by the owner (Distribution tab). */
  directories: IDirectoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const DirectorySchema = new Schema<IDirectoryEntry>({
  id: { type: String, required: true, maxlength: 40 },
  status: { type: String, enum: DIRECTORY_STATUSES, required: true },
  url: { type: String, maxlength: 2000 },
  submittedAt: { type: Date },
  liveAt: { type: Date },
  updatedAt: { type: Date, required: true },
}, { _id: false });

const PodcastSchema = new Schema<IPodcast>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  slug: { type: String, required: true, unique: true },
  guid: { type: String, required: true },
  title: { type: String, required: true, maxlength: 255 },
  author: { type: String, default: '', maxlength: 255 },
  description: { type: String, default: '', maxlength: 4000 },
  coverKey: { type: String },
  coverType: { type: String },
  coverSize: { type: Number },
  category: { type: String, default: '' },
  subcategory: { type: String },
  language: { type: String, default: 'en' },
  explicit: { type: Boolean, default: false },
  ownerName: { type: String, maxlength: 255 },
  ownerEmail: { type: String, maxlength: 320 },
  type: { type: String, enum: PODCAST_TYPES, default: 'episodic' },
  website: { type: String, maxlength: 2000 },
  locked: { type: Boolean, default: true },
  emailInFeed: { type: String, enum: EMAIL_IN_FEED },
  emailUntil: { type: Date },
  funding: { type: [{ _id: false, url: { type: String, maxlength: 2000 }, text: { type: String, maxlength: 128 } }], default: [] },
  txt: { type: [{ _id: false, purpose: { type: String, maxlength: 128 }, value: { type: String, maxlength: 4000 } }], default: [] },
  coverColor: { type: String, maxlength: 16 },
  directories: { type: [DirectorySchema], default: [] },
}, { timestamps: true });

withTakedown(PodcastSchema);

export const EPISODE_STATUSES = ['draft', 'scheduled', 'published'] as const;
export type EpisodeStatus = (typeof EPISODE_STATUSES)[number];
export type EpisodeMediaState = 'preparing' | 'ready' | 'error';

export interface IEpisodeChapter { start: number; title: string }

export interface IPodcastEpisode extends Document, ITrashed {
  podcastId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  guid: string;
  title: string;
  /** Show notes: plain text, or simple HTML kept to a short list of tags (services/podcast/showNotes.ts). */
  notes: string;
  season?: number;
  episode?: number;
  explicit?: boolean;
  status: EpisodeStatus;
  /** When a scheduled episode goes out; when a published one went out. */
  publishAt?: Date;
  publishedAt?: Date;
  source: { kind: 'export' | 'take'; id: mongoose.Types.ObjectId };
  media: { state: EpisodeMediaState; key?: string; type?: string; sizeBytes?: number; durationSec?: number; error?: string };
  chapters: IEpisodeChapter[];
  transcript?: { srtKey?: string; vttKey?: string; language?: string };
  /** Counted downloads (services/podcast/downloads.ts); kept while the episode exists. */
  downloads: number;
  /** The show's intro and outro added to this episode's sound (utils/bookendRules.ts), copied when it was made; absent = none. */
  bookends?: ResolvedBookends;
  jobId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const EpisodeSchema = new Schema<IPodcastEpisode>({
  podcastId: { type: Schema.Types.ObjectId, ref: 'Podcast', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  guid: { type: String, required: true, unique: true },
  title: { type: String, required: true, maxlength: 255 },
  notes: { type: String, default: '', maxlength: 20000 },
  season: { type: Number, min: 1 },
  episode: { type: Number, min: 1 },
  explicit: { type: Boolean },
  status: { type: String, enum: EPISODE_STATUSES, default: 'draft' },
  publishAt: { type: Date },
  publishedAt: { type: Date },
  source: {
    kind: { type: String, enum: ['export', 'take'], required: true },
    id: { type: Schema.Types.ObjectId, required: true },
  },
  media: {
    state: { type: String, enum: ['preparing', 'ready', 'error'], default: 'preparing' },
    key: { type: String },
    type: { type: String },
    sizeBytes: { type: Number },
    durationSec: { type: Number },
    error: { type: String },
  },
  chapters: { type: [{ _id: false, start: Number, title: String }], default: [] },
  transcript: { srtKey: String, vttKey: String, language: String },
  downloads: { type: Number, default: 0 },
  bookends: { type: Schema.Types.Mixed, default: undefined },
  jobId: { type: String },
}, { timestamps: true });

EpisodeSchema.index({ podcastId: 1, status: 1, publishAt: -1 });
withTrash(EpisodeSchema);

/**
 * One counted download: who (a salted hash of address and browser, never the
 * address itself) fetched which episode, kept only for the dedupe window and
 * the stats chart, then removed by the database (TTL, PODCAST_STATS_DAYS).
 */
export interface IPodcastDownload extends Document {
  episodeId: mongoose.Types.ObjectId;
  podcastId: mongoose.Types.ObjectId;
  visitor: string;
  at: Date;
}

const DownloadSchema = new Schema<IPodcastDownload>({
  episodeId: { type: Schema.Types.ObjectId, required: true },
  podcastId: { type: Schema.Types.ObjectId, required: true, index: true },
  visitor: { type: String, required: true },
  at: { type: Date, required: true, default: () => new Date() },
});
DownloadSchema.index({ episodeId: 1, visitor: 1, at: -1 });
DownloadSchema.index({ at: 1 }, { expireAfterSeconds: env.PODCAST_STATS_DAYS * 86400 });

export const Podcast = mongoose.model<IPodcast>('Podcast', PodcastSchema);
export const PodcastEpisode = mongoose.model<IPodcastEpisode>('PodcastEpisode', EpisodeSchema);
export const PodcastDownload = mongoose.model<IPodcastDownload>('PodcastDownload', DownloadSchema);
