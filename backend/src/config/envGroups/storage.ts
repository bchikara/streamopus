import { IS_PROD } from './mode';
import { num, optional, required } from '../envReaders';

/** Storage (R2), public API address, podcasts, watch links. One part of config/env.ts (the DEPLOY.md table group of the same name). */
export interface StorageEnv {
  /** Cloudflare R2 S3 endpoint (https://<account>.r2.cloudflarestorage.com). */
  R2_ENDPOINT: string;
  /** R2 API token key id (object read/write on the bucket). */
  R2_ACCESS_KEY_ID: string;
  /** R2 API token secret. */
  R2_SECRET_ACCESS_KEY: string;
  /** Media bucket (recordings, exports, clips, backups). */
  R2_BUCKET_NAME: string;
  /** Public address in front of media or the podcast feed, when a CDN is used. */
  CDN_URL: string;
  /** The API's public address for podcast feeds and episode files (https://api.example.com); empty: taken from each request. */
  PUBLIC_API_URL: string;
  /** Days a counted podcast download row (hashed address) is kept for dedupe and the stats chart. */
  PODCAST_STATS_DAYS: number;
  /** Salt for hashing a listener's address and browser; empty: JWT_SECRET (warned in production, config/secrets.ts). */
  PODCAST_STATS_SALT: string;
  /** Podcast Index API key and secret (services/podcast/podcastIndex.ts, add a feed by its address). Empty: "not set up", the owner submits on podcastindex.org instead. */
  PODCASTINDEX_KEY: string;
  /** Podcast Index API secret, with PODCASTINDEX_KEY. */
  PODCASTINDEX_SECRET: string;
  /** Signs webinar watch and unsubscribe links; empty: JWT_SECRET (warned in production). Old links keep working (services/watchTokenMigration.ts). */
  WATCH_TOKEN_SECRET: string;
}

export const storageEnv: StorageEnv = {
  R2_ENDPOINT: IS_PROD ? required('R2_ENDPOINT') : optional('R2_ENDPOINT', ''),
  R2_ACCESS_KEY_ID: IS_PROD ? required('R2_ACCESS_KEY_ID') : optional('R2_ACCESS_KEY_ID', ''),
  R2_SECRET_ACCESS_KEY: IS_PROD ? required('R2_SECRET_ACCESS_KEY') : optional('R2_SECRET_ACCESS_KEY', ''),
  R2_BUCKET_NAME: optional('R2_BUCKET_NAME', 'opus-recordings'),
  CDN_URL: optional('CDN_URL', ''),
  PUBLIC_API_URL: optional('PUBLIC_API_URL', '').replace(/\/+$/, ''),
  PODCAST_STATS_DAYS: Math.max(2, num('PODCAST_STATS_DAYS', 30)),
  PODCAST_STATS_SALT: optional('PODCAST_STATS_SALT', ''),
  PODCASTINDEX_KEY: optional('PODCASTINDEX_KEY', ''),
  PODCASTINDEX_SECRET: optional('PODCASTINDEX_SECRET', ''),
  WATCH_TOKEN_SECRET: optional('WATCH_TOKEN_SECRET', ''),
};
