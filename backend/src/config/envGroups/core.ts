import { IS_PROD, NODE_ENV } from './mode';
import { bool, num, optional, processRole, required, type NodeEnv, type ProcessRole } from '../envReaders';

/** Core, processes, Redis, uploads, backups, streams. One part of config/env.ts (the DEPLOY.md table group of the same name). */
export interface CoreEnv {
  /** production on every hosted server: turns on the production refusals (licences, test-only switches) and the required secrets. */
  NODE_ENV: NodeEnv;
  /** The API port inside the container (the load balancer forwards 443 to it). */
  PORT: number;
  /** Local development only (self-signed certs in ../certs); behind a load balancer TLS ends there, so leave it off. */
  USE_HTTPS: boolean;
  /** Verbose logs. Must be unset in production. */
  DEBUG: boolean;

  /** The database (MongoDB Atlas in production: mongodb+srv://...). */
  MONGODB_URI: string;
  /** Redis for queues, sockets, rate limits and leases (config/redis.ts); see REDIS_URL for a managed one. */
  REDIS_HOST: string;
  /** Port of REDIS_HOST. */
  REDIS_PORT: number;
  /** One address for a managed Redis (redis://, or rediss:// for TLS); wins over host, port and password when set. */
  REDIS_URL: string;
  /** Redis ACL user (managed Redis), with REDIS_PASSWORD. */
  REDIS_USERNAME: string;
  /** Redis password (managed Redis). */
  REDIS_PASSWORD: string;
  /** TLS to Redis (most managed providers); a rediss:// REDIS_URL turns it on too. */
  REDIS_TLS: boolean;
  /** What this process runs: all (API, sockets, queues and timed loops; the default), api, or worker (dist/worker.js). docs/DEPLOY.md. */
  PROCESS_ROLE: ProcessRole;
  /** How long a stopping process waits for open requests and running jobs before it exits anyway. */
  SHUTDOWN_TIMEOUT_MS: number;
  /** Worker role only: the port of its /health/live and /health/ready. */
  WORKER_HEALTH_PORT: number;
  /** Run the timed loops and boot recoveries (reminders, sweeps, export recovery) on this job process. On exactly one. */
  TIMED_LOOPS: boolean;
  /** Proxy hops in front of the app (load balancer = 1), so rate limits see the visitor's address. */
  TRUST_PROXY: number;
  /** Refuse work past a plan's monthly limits (usage is always counted). On in production. */
  USAGE_ENFORCE: boolean;
  /** Largest file a person can add to their Library, by either upload route, in GB. */
  UPLOAD_MAX_GB: number;
  /** Start the transcript by itself once an added file is ready (the plan's AI minutes still apply). */
  UPLOAD_AUTO_TRANSCRIBE: boolean;
  /** TEST ONLY: let imports from a link reach private, loopback and link-local addresses and any port (the e2e test serves its file from localhost). Never honoured in production, whatever it is set to. */
  URL_IMPORT_ALLOW_PRIVATE: boolean;
  /** Add recordings > From Google Drive: the browser API key the Google Picker needs (restrict it to the site's address and the Picker API). With GOOGLE_CLIENT_ID it turns the Drive option on; empty keeps it "not set up". */
  GOOGLE_PICKER_API_KEY: string;
  /** Add recordings > From Dropbox: the Dropbox app key for the Chooser. Empty keeps it "not set up". */
  DROPBOX_APP_KEY: string;
  /** Sentry project key; empty keeps error reporting off. */
  SENTRY_DSN: string;
  /** Product analytics project key (PostHog); empty keeps product analytics off (services/analytics, docs/ANALYTICS.md). */
  ANALYTICS_KEY: string;
  /** Where events go: PostHog EU cloud by default; a self-hosted PostHog address works too. */
  ANALYTICS_HOST: string;
  /** Write every accepted event to the log (local checks); sends nothing unless ANALYTICS_KEY is set. */
  ANALYTICS_DEBUG: boolean;
  /** Back the database up to the bucket once a day (services/backup.ts). */
  BACKUP_ENABLED: boolean;
  /** Days of daily database backups kept in the bucket. */
  BACKUP_KEEP_DAYS: number;
  /** The server's backup copy of each person in a take (services/backupCopy/); needs LiveKit egress and R2. */
  REC_BACKUP_ENABLED: boolean;
  /** Days a person's backup copy is kept once their own recording fully arrived and was assembled. */
  REC_BACKUP_KEEP_DAYS: number;
  /** Minutes after a take ends to wait for a person's own upload before their backup copy is used instead. */
  REC_BACKUP_WAIT_MIN: number;
  /** Largest zip part of "Download all my content" in MB (default 2048, like Google Takeout; kept under 4096, no zip64); a file larger than a part is offered as its own link. */
  CONTENT_EXPORT_PART_MB: number;
  /** Private test streams: where the encoder sends (rtmp://host/app; a random key is added) and that server's player for the same app. Empty keeps them off. */
  TEST_STREAM_RTMP_URL: string;
  /** Player address for TEST_STREAM_RTMP_URL (HLS over HTTPS). */
  TEST_STREAM_PLAYER_URL: string;
  /** The webinar watch page's own feed (large-audience view-only mode): where the program egress also sends (rtmp://host/app; the webinar's secret key is added) and the same server's HLS base (<base>/<key>/index.m3u8). Empty keeps it off. */
  AUDIENCE_RTMP_URL: string;
  /** HLS base address for AUDIENCE_RTMP_URL. */
  AUDIENCE_HLS_URL: string;
  /** The media server's publish account (deploy/mediamtx/mediamtx.yml): added to every test-stream and audience push as ?user=&pass=. Empty: no credential (local dev). */
  MEDIA_PUBLISH_USER: string;
  /** Password of MEDIA_PUBLISH_USER; the same value as the server's MTX_AUTHINTERNALUSERS_0_PASS. Random, never the HLS path key. */
  MEDIA_PUBLISH_PASS: string;
}

export const coreEnv: CoreEnv = {
  NODE_ENV,
  PORT: num('PORT', 8000),
  USE_HTTPS: bool('USE_HTTPS', false),
  DEBUG: bool('DEBUG', !IS_PROD),

  MONGODB_URI: required('MONGODB_URI'),
  REDIS_HOST: optional('REDIS_HOST', '127.0.0.1'),
  REDIS_PORT: num('REDIS_PORT', 6379),
  REDIS_URL: optional('REDIS_URL', ''),
  REDIS_USERNAME: optional('REDIS_USERNAME', ''),
  REDIS_PASSWORD: optional('REDIS_PASSWORD', ''),
  REDIS_TLS: bool('REDIS_TLS', false),
  PROCESS_ROLE: processRole(),
  SHUTDOWN_TIMEOUT_MS: Math.max(1000, num('SHUTDOWN_TIMEOUT_MS', 25_000)),
  WORKER_HEALTH_PORT: num('WORKER_HEALTH_PORT', 8001),
  TIMED_LOOPS: bool('TIMED_LOOPS', true),
  TRUST_PROXY: num('TRUST_PROXY', 0),
  USAGE_ENFORCE: bool('USAGE_ENFORCE', IS_PROD),
  UPLOAD_MAX_GB: Math.max(1, num('UPLOAD_MAX_GB', 10)),
  UPLOAD_AUTO_TRANSCRIBE: bool('UPLOAD_AUTO_TRANSCRIBE', true),
  URL_IMPORT_ALLOW_PRIVATE: !IS_PROD && bool('URL_IMPORT_ALLOW_PRIVATE', false),
  GOOGLE_PICKER_API_KEY: optional('GOOGLE_PICKER_API_KEY', ''),
  DROPBOX_APP_KEY: optional('DROPBOX_APP_KEY', ''),
  SENTRY_DSN: optional('SENTRY_DSN', ''),
  ANALYTICS_KEY: optional('ANALYTICS_KEY', ''),
  ANALYTICS_HOST: optional('ANALYTICS_HOST', 'https://eu.i.posthog.com').replace(/\/+$/, ''),
  ANALYTICS_DEBUG: bool('ANALYTICS_DEBUG', false),
  BACKUP_ENABLED: bool('BACKUP_ENABLED', false),
  BACKUP_KEEP_DAYS: num('BACKUP_KEEP_DAYS', 30),
  REC_BACKUP_ENABLED: bool('REC_BACKUP_ENABLED', true),
  REC_BACKUP_KEEP_DAYS: Math.max(0, num('REC_BACKUP_KEEP_DAYS', 7)),
  REC_BACKUP_WAIT_MIN: Math.max(0, num('REC_BACKUP_WAIT_MIN', 30)),
  CONTENT_EXPORT_PART_MB: Math.min(3800, Math.max(1, num('CONTENT_EXPORT_PART_MB', 2048))),
  TEST_STREAM_RTMP_URL: optional('TEST_STREAM_RTMP_URL', ''),
  TEST_STREAM_PLAYER_URL: optional('TEST_STREAM_PLAYER_URL', ''),
  AUDIENCE_RTMP_URL: optional('AUDIENCE_RTMP_URL', ''),
  AUDIENCE_HLS_URL: optional('AUDIENCE_HLS_URL', ''),
  MEDIA_PUBLISH_USER: optional('MEDIA_PUBLISH_USER', 'cue-publisher'),
  MEDIA_PUBLISH_PASS: optional('MEDIA_PUBLISH_PASS', ''),
};
