import dotenv from 'dotenv';
import path from 'path';
dotenv.config();

type NodeEnv = 'development' | 'production' | 'test';
type EmailMode = 'send' | 'outbox';

interface Env {
  NODE_ENV: NodeEnv;
  PORT: number;
  USE_HTTPS: boolean;
  DEBUG: boolean;

  MONGODB_URI: string;
  REDIS_HOST: string;
  REDIS_PORT: number;
  /** Proxy hops in front of the app (load balancer = 1), so rate limits see the visitor's address. */
  TRUST_PROXY: number;
  /** Refuse work past a plan's monthly limits (usage is always counted). On in production. */
  USAGE_ENFORCE: boolean;
  /** Largest file a person can add to their Library, by either upload route, in GB. */
  UPLOAD_MAX_GB: number;
  /** Start the transcript by itself once an added file is ready (the plan's AI minutes still apply). */
  UPLOAD_AUTO_TRANSCRIBE: boolean;
  /**
   * TEST ONLY: let imports from a link reach private, loopback and link-local
   * addresses and any port (the e2e test serves its file from localhost). Never
   * honoured in production, whatever it is set to.
   */
  URL_IMPORT_ALLOW_PRIVATE: boolean;
  /**
   * Add recordings > From Google Drive: the browser API key the Google Picker
   * needs (restrict it to the site's address and the Picker API). With
   * GOOGLE_CLIENT_ID it turns the Drive option on; empty keeps it "not set up".
   */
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
  BACKUP_KEEP_DAYS: number;
  /** The server's backup copy of each person in a take (services/backupCopy/); needs LiveKit egress and R2. */
  REC_BACKUP_ENABLED: boolean;
  /** Days a person's backup copy is kept once their own recording fully arrived and was assembled. */
  REC_BACKUP_KEEP_DAYS: number;
  /** Minutes after a take ends to wait for a person's own upload before their backup copy is used instead. */
  REC_BACKUP_WAIT_MIN: number;
  /** Private test streams: where the encoder sends (rtmp://host/app; a random key is added) and that server's player for the same app. Empty keeps them off. */
  TEST_STREAM_RTMP_URL: string;
  TEST_STREAM_PLAYER_URL: string;
  /**
   * The webinar watch page's own feed (large-audience view-only mode): where the
   * program egress also sends (rtmp://host/app; the webinar's secret key is added)
   * and the same server's HLS base (<base>/<key>/index.m3u8). Empty keeps it off.
   */
  AUDIENCE_RTMP_URL: string;
  AUDIENCE_HLS_URL: string;

  JWT_SECRET: string;
  JWT_REFRESH_SECRET: string;
  JWT_EXPIRE: string;
  JWT_REFRESH_EXPIRE: string;

  FRONTEND_URL: string;

  R2_ENDPOINT: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_BUCKET_NAME: string;
  CDN_URL: string;
  /** The API's public address for podcast feeds and episode files (https://api.example.com); empty: taken from each request. */
  PUBLIC_API_URL: string;
  /** Days a counted podcast download row (hashed address) is kept for dedupe and the stats chart. */
  PODCAST_STATS_DAYS: number;
  /** Salt for hashing a listener's address and browser; empty: JWT_SECRET (warned in production, config/secrets.ts). */
  PODCAST_STATS_SALT: string;
  /** Podcast Index API key and secret (services/podcast/podcastIndex.ts, add a feed by its address). Empty: "not set up", the owner submits on podcastindex.org instead. */
  PODCASTINDEX_KEY: string;
  PODCASTINDEX_SECRET: string;
  /** Signs webinar watch and unsubscribe links; empty: JWT_SECRET (warned in production). Old links keep working (services/watchTokenMigration.ts). */
  WATCH_TOKEN_SECRET: string;

  LIVEKIT_API_KEY: string;
  LIVEKIT_API_SECRET: string;
  LIVEKIT_WS_URL: string;
  /** Cue's stream renderer page (LiveKit custom egress template). Empty = LiveKit's default layout. */
  EGRESS_TEMPLATE_URL: string;
  /** How long a show waits for a host who dropped out before ending (services/hostPresence.ts). */
  HOST_GRACE_SECONDS: number;
  /** Editor exports (services/export): exports rendering at once in this process. */
  EXPORT_WORKER_CONCURRENCY: number;
  /** ffmpeg commands one export runs at once. */
  EXPORT_CHUNK_CONCURRENCY: number;
  /** A source file up to this size is copied to local disk for an export; a larger one is read from storage in ranges. */
  EXPORT_LOCAL_INPUT_MAX_MB: number;
  EXPORT_BROWSER_PATH: string;
  /** The Python with numpy and OpenCV that finds people for Keep in frame (assets/subject/detect.py). */
  SUBJECT_PYTHON: string;
  /** Clip detection also listens and looks (laughter, loud moments, movement; services/avSignals). Off: transcript only. */
  CLIP_AV_SIGNALS: boolean;
  /** JSON of points per sound/picture signal, e.g. {"laughter":14,"motion":0} (utils/clipAvScore DEFAULT_AV_WEIGHTS). Empty: the defaults. */
  CLIP_AV_WEIGHTS: string;
  EXPORT_LAYER_URL: string;
  EXPORT_OVERLAY_LOAD_MS: number;

  EMAIL_USER: string;
  EMAIL_APP_PASSWORD: string;
  EMAIL_FROM: string;
  /** 'send' mails through SMTP; 'outbox' writes each message as a JSON file to EMAIL_OUTBOX_DIR and sends nothing (dev, checks, e2e). */
  EMAIL_MODE: EmailMode;
  EMAIL_OUTBOX_DIR: string;
  /** SMTP host of the sending provider (Postmark, SES, Resend...). Empty: Gmail with EMAIL_USER / EMAIL_APP_PASSWORD (dev only; docs/EMAILS.md). */
  EMAIL_SMTP_HOST: string;
  EMAIL_SMTP_PORT: number;
  /** Domain after the @ in every Message-ID (your sending domain). Empty: the From address's domain. */
  EMAIL_MESSAGE_ID_DOMAIN: string;
  /** Shared secret the provider's bounce/complaint webhook sends as X-Email-Webhook-Key. Empty turns the webhook off. */
  EMAIL_WEBHOOK_SECRET: string;
  /** Where the public contact form delivers. Empty disables the form (it answers 503). */
  CONTACT_INBOX: string;
  /** Where support chat messages are emailed (services/support/). Empty: logged only. */
  SUPPORT_EMAIL: string;
  /** Shared secret for the team's reply route (/api/support/internal). Empty turns that route off. */
  SUPPORT_REPLY_KEY: string;
  /** The API's public address, for the thread link in the team's email. Empty: this server on localhost. */
  SUPPORT_API_URL: string;
  /** Comma-separated user ids of the Cue support team (staff inbox at /support/inbox). ADMIN_USER_ID is always staff. Empty: inbox off. */
  SUPPORT_STAFF_IDS: string;
  /** Hours the person is promised a first reply in (shown in support chat; SLA chips in the inbox). */
  SUPPORT_REPLY_HOURS: number;
  /** Optional help-desk webhook (Plain, Front, Help Scout via Zapier...): new threads and messages are POSTed here as JSON. Empty: off. */
  SUPPORT_HELPDESK_WEBHOOK_URL: string;
  /** Signs the help-desk webhook body (X-Cue-Signature: sha256=<hmac>). Required for the webhook to send. */
  SUPPORT_HELPDESK_SECRET: string;
  /** Inbound mail: replies by email land in the thread. Address like reply@inbound.example.com (plus-addressed per thread). Empty: off. */
  SUPPORT_INBOUND_ADDRESS: string;
  /** Shared secret for POST /api/support/inbound (X-Support-Inbound-Key or HTTP Basic password) and for signing reply addresses. */
  SUPPORT_INBOUND_SECRET: string;
  /** Encrypts saved stream keys (Setups). Required in production; dev falls back to JWT_SECRET. */
  STREAM_KEY_SECRET: string;

  /** Seals stored platform tokens (YouTube, TikTok). Empty: the stream key secret is used. */
  SOCIAL_TOKEN_SECRET: string;
  /** Publishing to YouTube (services/social/): the Google Cloud OAuth client. Empty keeps it "not set up". */
  YOUTUBE_CLIENT_ID: string;
  YOUTUBE_CLIENT_SECRET: string;
  /** The Google Cloud project passed YouTube's API audit: uploads may be public or unlisted. Off: private only. */
  YOUTUBE_AUDITED: boolean;
  /** The project's YouTube Data API units per day (Google's default is 10,000). */
  YOUTUBE_DAILY_QUOTA: number;
  /** Units one videos.insert costs on Google's quota calculator. */
  YOUTUBE_UPLOAD_UNITS: number;
  /** YouTube units kept for uploads: results fetching waits for the next day when fewer than this would remain. */
  YOUTUBE_METRICS_RESERVE: number;
  /** Post results fetching (services/social/metrics): on unless set to false. */
  SOCIAL_METRICS_ENABLED: boolean;
  /** Publishing to TikTok: the TikTok for Developers app (Login Kit + Content Posting API). Empty keeps it "not set up". */
  TIKTOK_CLIENT_KEY: string;
  TIKTOK_CLIENT_SECRET: string;
  /** The TikTok app passed the Content Posting audit: direct posts may be public. Off: drafts to the inbox or only-me posts. */
  TIKTOK_AUDITED: boolean;
  /** Publishing to Instagram and Facebook Pages: the Meta app (Facebook Login for Business). Empty keeps both "not set up". */
  META_APP_ID: string;
  META_APP_SECRET: string;
  /** Facebook Login for Business configuration id (permissions picked in the app dashboard). Empty: scopes are sent instead. */
  META_CONFIG_ID: string;
  /** The Meta app passed App Review for the publishing permissions: anyone may connect. Off: only people with a role on the app. */
  META_APP_REVIEWED: boolean;
  /** Publishing to LinkedIn: the LinkedIn developer app (Share on LinkedIn + Sign In with OpenID Connect). Empty keeps it "not set up". */
  LINKEDIN_CLIENT_ID: string;
  LINKEDIN_CLIENT_SECRET: string;
  /** The app was approved for the Community Management API: posting to Company Pages the member administers. */
  LINKEDIN_ORG_POSTING: boolean;
  /** LinkedIn approved the app for post analytics (Community Management API: r_member_postAnalytics, r_organization_social). Off: LinkedIn results say they wait for that approval. */
  LINKEDIN_POST_ANALYTICS: boolean;
  /** LinkedIn-Version header for the versioned /rest API (YYYYMM). */
  LINKEDIN_API_VERSION: string;
  /** Publishing to X: the X developer app's OAuth 2.0 client (confidential). Empty keeps it "not set up". */
  X_CLIENT_ID: string;
  X_CLIENT_SECRET: string;
  /** Stream chat (services/streamChat/): read chat from YouTube and Twitch while live. Off: every platform shows "not connected", nothing calls out. */
  STREAM_CHAT_CONNECT: boolean;
  /** Stream chat: also read Facebook Page live comments (polling the Graph API). Off until Meta App Review grants the Page comment permissions. */
  STREAM_CHAT_FACEBOOK: boolean;
  /** Stream chat saved with a take is deleted this many days after it was written, even while the take is kept (0 = kept with the take). */
  STREAM_CHAT_KEEP_DAYS: number;
  /** Meeting agent actions (services/connectors/): Linear's OAuth app. Empty keeps Linear "not set up". */
  LINEAR_CLIENT_ID: string;
  LINEAR_CLIENT_SECRET: string;
  /** Meeting agent actions: the Slack app (OAuth v2, incoming-webhook scope). Empty keeps Slack "not set up". */
  SLACK_CLIENT_ID: string;
  SLACK_CLIENT_SECRET: string;
  /** Meeting agent actions: the Atlassian OAuth 2.0 (3LO) app for Jira. Empty keeps Jira "not set up". */
  JIRA_CLIENT_ID: string;
  JIRA_CLIENT_SECRET: string;
  /** Meeting agent actions: the Asana OAuth app. Empty keeps Asana "not set up". */
  ASANA_CLIENT_ID: string;
  ASANA_CLIENT_SECRET: string;
  /** Meeting agent actions: the Notion public integration (OAuth). Empty keeps Notion "not set up". */
  NOTION_CLIENT_ID: string;
  NOTION_CLIENT_SECRET: string;
  /** Meeting agent actions: a Google OAuth client for Calendar (calendar.events). May be the same client as YouTube's. Empty keeps Google Calendar "not set up". */
  GOOGLE_CALENDAR_CLIENT_ID: string;
  GOOGLE_CALENDAR_CLIENT_SECRET: string;
  /** The one Twitch developer app: going live by signing in (services/social/twitchApi.ts) and stream alerts (EventSub, services/alerts/sources/). Empty keeps both "not set up". */
  TWITCH_CLIENT_ID: string;
  TWITCH_CLIENT_SECRET: string;
  /** Redis key prefix of the publish queue (default 'bull', Bull's own). Checks set a throwaway one so they never take real jobs. */
  SOCIAL_QUEUE_PREFIX: string;
  /** Public API (/api/v1): requests per minute per API key. */
  API_RATE_PER_MIN: number;
  /** Request header the edge sets with the visitor's two-letter country (Cloudflare: cf-ipcountry); the only location kept about an API key's use. */
  API_COUNTRY_HEADER: string;
  /** TEST ONLY: let webhook endpoints be private or loopback addresses on any port (the checks run a local receiver). Never honoured in production. */
  WEBHOOK_ALLOW_PRIVATE: boolean;
  /** TEST ONLY: multiplies the webhook retry waits (checks use a tiny value). Always 1 in production. */
  WEBHOOK_BACKOFF_SCALE: number;
  /** The Engager (services/engage/): days a pulled comment is kept after it was written. */
  ENGAGE_KEEP_DAYS: number;
  /** Share of YouTube's daily quota the Engager may spend on comments (0..1). */
  ENGAGE_YT_SHARE: number;
  /** Uploads (with thumbnail) that must still fit in the day after any comment call. */
  ENGAGE_RESERVE_UPLOADS: number;
  /** Minutes between polls of one account while it has a post from the last 7 days (else 4x longer). */
  ENGAGE_POLL_MIN: number;
  /** YouTube units per Pacific day that live-chat alerts may spend, across every host (the rest stays for uploads). */
  ALERT_YOUTUBE_DAILY_UNITS: number;
  /** Shortest wait between two live-chat reads per stream, ms (YouTube's own pollingIntervalMillis wins when longer). */
  ALERT_YOUTUBE_POLL_MS: number;

  GOOGLE_CLIENT_ID: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;

  TRANSCRIPTION_API_URL: string;
  TRANSCRIPTION_WEBHOOK_SECRET: string;
  TRANSLATION_SERVICE_URL: string;
  TRANSLATION_HEALTH_URL: string;
  TTS_SERVICE_URL: string;
  /**
   * AI providers (services/aiProviders/, docs/AI_PROVIDERS.md). Which one runs
   * each feature; a missing key keeps that feature in its "not set up" state.
   * In production `local-dev` translation and TTS are refused (licences).
   */
  TRANSCRIBE_PROVIDER: string;
  TRANSLATE_PROVIDER: string;
  TTS_PROVIDER: string;
  DEEPGRAM_API_KEY: string;
  DEEPGRAM_MODEL: string;
  ASSEMBLYAI_API_KEY: string;
  ASSEMBLYAI_SPEECH_MODEL: string;
  OPENAI_API_KEY: string;
  OPENAI_TRANSCRIBE_MODEL: string;
  DEEPL_API_KEY: string;
  GOOGLE_CLOUD_API_KEY: string;
  ELEVENLABS_API_KEY: string;
  ELEVENLABS_MODEL: string;
  AZURE_SPEECH_KEY: string;
  AZURE_SPEECH_REGION: string;
  TTS_VOICE_FEMALE: string;
  TTS_VOICE_MALE: string;
  /** Audio enhance (services/audioEnhance/): `local` (ffmpeg here, default) or `auphonic` with AUPHONIC_API_KEY. */
  ENHANCE_PROVIDER: string;
  AUPHONIC_API_KEY: string;
  /** AI avatar video (services/aiAvatar/): `none` (default, off) or `tavus` with TAVUS_API_KEY. */
  AVATAR_PROVIDER: string;
  TAVUS_API_KEY: string;
  /** Anthropic API key for AI writing (titles, descriptions, tags). Empty keeps those features off (503). */
  ANTHROPIC_API_KEY: string;
  /**
   * Stripe billing (config/billing.ts). Without the secret key, the webhook
   * secret and at least one price, payments are "not set up": everyone stays
   * on their current plan and the Billing page says so.
   */
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  /** Price ids (price_...) per paid plan and interval; an empty one is simply not offered. */
  STRIPE_PRICE_CREATOR_MONTHLY: string;
  STRIPE_PRICE_CREATOR_YEARLY: string;
  STRIPE_PRICE_PRO_MONTHLY: string;
  STRIPE_PRICE_PRO_YEARLY: string;
  STRIPE_PRICE_BUSINESS_MONTHLY: string;
  STRIPE_PRICE_BUSINESS_YEARLY: string;
  /** Customer Portal configuration id (bpc_...); empty uses the account's default portal. */
  STRIPE_PORTAL_CONFIG: string;
  /** Free trial on a first subscription, in days; 0 = no trial. */
  STRIPE_TRIAL_DAYS: number;
  /** Days a past-due subscription keeps its plan before the account drops to Free. */
  BILLING_GRACE_DAYS: number;
  /**
   * Creators selling webinar tickets (config/payments.ts): signing secret of
   * the Connect webhook endpoint (events from connected accounts). With
   * STRIPE_SECRET_KEY, selling is "set up"; without either it is off.
   */
  STRIPE_CONNECT_WEBHOOK_SECRET: string;
  /** Cue's fee on each ticket, in percent (owner decision; PRODUCT_VISION says 5). */
  TICKET_FEE_PERCENT: number;
  /** Stripe-Version sent on the v2 Accounts calls (v1 calls use the account's pinned version). */
  STRIPE_API_VERSION: string;

  ADMIN_USER_ID: string;
  CHUNK_RETENTION_DAYS: number;
}

function required(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (value === undefined || value === '') {
    throw new Error(`Missing required env var: ${key}`);
  }
  return value;
}

function optional(key: string, fallback: string): string {
  return process.env[key] ?? fallback;
}

function num(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number(raw);
  if (Number.isNaN(parsed)) throw new Error(`Env var ${key} must be a number, got "${raw}"`);
  return parsed;
}

function bool(key: string, fallback: boolean): boolean {
  const raw = process.env[key];
  if (raw === undefined) return fallback;
  return raw === 'true' || raw === '1';
}

function nodeEnv(): NodeEnv {
  const v = process.env.NODE_ENV;
  if (v === 'production' || v === 'test') return v;
  return 'development';
}

const NODE_ENV = nodeEnv();
const IS_PROD = NODE_ENV === 'production';

// Unset keeps production as it was (send); NODE_ENV=test never sends.
function emailMode(): EmailMode {
  const raw = process.env.EMAIL_MODE;
  if (raw === undefined || raw === '') return NODE_ENV === 'test' ? 'outbox' : 'send';
  if (raw === 'send' || raw === 'outbox') return raw;
  throw new Error(`Env var EMAIL_MODE must be "send" or "outbox", got "${raw}"`);
}

export const env: Env = {
  NODE_ENV,
  PORT: num('PORT', 8000),
  USE_HTTPS: bool('USE_HTTPS', false),
  DEBUG: bool('DEBUG', !IS_PROD),

  MONGODB_URI: required('MONGODB_URI'),
  REDIS_HOST: optional('REDIS_HOST', '127.0.0.1'),
  REDIS_PORT: num('REDIS_PORT', 6379),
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
  TEST_STREAM_RTMP_URL: optional('TEST_STREAM_RTMP_URL', ''),
  TEST_STREAM_PLAYER_URL: optional('TEST_STREAM_PLAYER_URL', ''),
  AUDIENCE_RTMP_URL: optional('AUDIENCE_RTMP_URL', ''),
  AUDIENCE_HLS_URL: optional('AUDIENCE_HLS_URL', ''),

  JWT_SECRET: required('JWT_SECRET'),
  JWT_REFRESH_SECRET: required('JWT_REFRESH_SECRET'),
  JWT_EXPIRE: optional('JWT_EXPIRE', '15m'),
  JWT_REFRESH_EXPIRE: optional('JWT_REFRESH_EXPIRE', '30d'),

  FRONTEND_URL: optional('FRONTEND_URL', 'http://localhost:3000'),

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

  LIVEKIT_API_KEY: optional('LIVEKIT_API_KEY', 'devkey'),
  LIVEKIT_API_SECRET: optional('LIVEKIT_API_SECRET', 'secret'),
  LIVEKIT_WS_URL: optional('LIVEKIT_WS_URL', 'ws://localhost:7880'),
  EGRESS_TEMPLATE_URL: optional('EGRESS_TEMPLATE_URL', ''),
  HOST_GRACE_SECONDS: Math.max(10, num('HOST_GRACE_SECONDS', 180)),
  EXPORT_WORKER_CONCURRENCY: Math.max(1, num('EXPORT_WORKER_CONCURRENCY', 2)),
  EXPORT_CHUNK_CONCURRENCY: Math.max(1, num('EXPORT_CHUNK_CONCURRENCY', 2)),
  EXPORT_LOCAL_INPUT_MAX_MB: Math.max(0, num('EXPORT_LOCAL_INPUT_MAX_MB', 512)),
  // The headless browser that draws added layers (docs/editor/EXPORT_WORKER.md); empty: Playwright's own chromium-headless-shell.
  EXPORT_BROWSER_PATH: optional('EXPORT_BROWSER_PATH', ''),
  SUBJECT_PYTHON: optional('SUBJECT_PYTHON', 'python3'),
  CLIP_AV_SIGNALS: bool('CLIP_AV_SIGNALS', true),
  CLIP_AV_WEIGHTS: optional('CLIP_AV_WEIGHTS', ''),
  // Where the export's layer page is served (frontend app/export-layer); empty: FRONTEND_URL.
  EXPORT_LAYER_URL: optional('EXPORT_LAYER_URL', ''),
  EXPORT_OVERLAY_LOAD_MS: Math.max(2000, num('EXPORT_OVERLAY_LOAD_MS', 15000)),

  EMAIL_USER: optional('EMAIL_USER', ''),
  EMAIL_APP_PASSWORD: optional('EMAIL_APP_PASSWORD', ''),
  // Empty: EMAIL_USER, then a local placeholder (services/emailService.ts senderAddress).
  EMAIL_FROM: optional('EMAIL_FROM', ''),
  EMAIL_MODE: emailMode(),
  // backend/.outbox, wherever the server is started from.
  // backend/.outbox; __dirname is missing when a check bundles this file as an ES module, which runs from backend/.
  EMAIL_OUTBOX_DIR: path.resolve(optional('EMAIL_OUTBOX_DIR', '') || (typeof __dirname === 'string' ? path.join(__dirname, '..', '..', '.outbox') : '.outbox')),
  EMAIL_SMTP_HOST: optional('EMAIL_SMTP_HOST', ''),
  EMAIL_SMTP_PORT: num('EMAIL_SMTP_PORT', 587),
  EMAIL_MESSAGE_ID_DOMAIN: optional('EMAIL_MESSAGE_ID_DOMAIN', ''),
  EMAIL_WEBHOOK_SECRET: optional('EMAIL_WEBHOOK_SECRET', ''),
  CONTACT_INBOX: optional('CONTACT_INBOX', ''),
  SUPPORT_EMAIL: optional('SUPPORT_EMAIL', ''),
  SUPPORT_REPLY_KEY: optional('SUPPORT_REPLY_KEY', ''),
  SUPPORT_API_URL: optional('SUPPORT_API_URL', ''),
  SUPPORT_STAFF_IDS: optional('SUPPORT_STAFF_IDS', ''),
  SUPPORT_REPLY_HOURS: num('SUPPORT_REPLY_HOURS', 24),
  SUPPORT_HELPDESK_WEBHOOK_URL: optional('SUPPORT_HELPDESK_WEBHOOK_URL', ''),
  SUPPORT_HELPDESK_SECRET: optional('SUPPORT_HELPDESK_SECRET', ''),
  SUPPORT_INBOUND_ADDRESS: optional('SUPPORT_INBOUND_ADDRESS', ''),
  SUPPORT_INBOUND_SECRET: optional('SUPPORT_INBOUND_SECRET', ''),
  STREAM_KEY_SECRET: IS_PROD ? required('STREAM_KEY_SECRET') : optional('STREAM_KEY_SECRET', ''),

  SOCIAL_TOKEN_SECRET: optional('SOCIAL_TOKEN_SECRET', ''),
  YOUTUBE_CLIENT_ID: optional('YOUTUBE_CLIENT_ID', ''),
  YOUTUBE_CLIENT_SECRET: optional('YOUTUBE_CLIENT_SECRET', ''),
  YOUTUBE_AUDITED: bool('YOUTUBE_AUDITED', false),
  YOUTUBE_DAILY_QUOTA: num('YOUTUBE_DAILY_QUOTA', 10_000),
  YOUTUBE_UPLOAD_UNITS: num('YOUTUBE_UPLOAD_UNITS', 1600),
  YOUTUBE_METRICS_RESERVE: num('YOUTUBE_METRICS_RESERVE', 3400),
  SOCIAL_METRICS_ENABLED: bool('SOCIAL_METRICS_ENABLED', true),
  TIKTOK_CLIENT_KEY: optional('TIKTOK_CLIENT_KEY', ''),
  TIKTOK_CLIENT_SECRET: optional('TIKTOK_CLIENT_SECRET', ''),
  TIKTOK_AUDITED: bool('TIKTOK_AUDITED', false),
  META_APP_ID: optional('META_APP_ID', ''),
  META_APP_SECRET: optional('META_APP_SECRET', ''),
  META_CONFIG_ID: optional('META_CONFIG_ID', ''),
  META_APP_REVIEWED: bool('META_APP_REVIEWED', false),
  LINKEDIN_CLIENT_ID: optional('LINKEDIN_CLIENT_ID', ''),
  LINKEDIN_CLIENT_SECRET: optional('LINKEDIN_CLIENT_SECRET', ''),
  LINKEDIN_ORG_POSTING: bool('LINKEDIN_ORG_POSTING', false),
  LINKEDIN_POST_ANALYTICS: bool('LINKEDIN_POST_ANALYTICS', false),
  LINKEDIN_API_VERSION: optional('LINKEDIN_API_VERSION', '202510'),
  X_CLIENT_ID: optional('X_CLIENT_ID', ''),
  X_CLIENT_SECRET: optional('X_CLIENT_SECRET', ''),
  STREAM_CHAT_CONNECT: bool('STREAM_CHAT_CONNECT', false),
  STREAM_CHAT_FACEBOOK: bool('STREAM_CHAT_FACEBOOK', false),
  STREAM_CHAT_KEEP_DAYS: num('STREAM_CHAT_KEEP_DAYS', 365),
  LINEAR_CLIENT_ID: optional('LINEAR_CLIENT_ID', ''),
  LINEAR_CLIENT_SECRET: optional('LINEAR_CLIENT_SECRET', ''),
  SLACK_CLIENT_ID: optional('SLACK_CLIENT_ID', ''),
  SLACK_CLIENT_SECRET: optional('SLACK_CLIENT_SECRET', ''),
  JIRA_CLIENT_ID: optional('JIRA_CLIENT_ID', ''),
  JIRA_CLIENT_SECRET: optional('JIRA_CLIENT_SECRET', ''),
  ASANA_CLIENT_ID: optional('ASANA_CLIENT_ID', ''),
  ASANA_CLIENT_SECRET: optional('ASANA_CLIENT_SECRET', ''),
  NOTION_CLIENT_ID: optional('NOTION_CLIENT_ID', ''),
  NOTION_CLIENT_SECRET: optional('NOTION_CLIENT_SECRET', ''),
  GOOGLE_CALENDAR_CLIENT_ID: optional('GOOGLE_CALENDAR_CLIENT_ID', ''),
  GOOGLE_CALENDAR_CLIENT_SECRET: optional('GOOGLE_CALENDAR_CLIENT_SECRET', ''),
  TWITCH_CLIENT_ID: optional('TWITCH_CLIENT_ID', ''),
  TWITCH_CLIENT_SECRET: optional('TWITCH_CLIENT_SECRET', ''),
  SOCIAL_QUEUE_PREFIX: optional('SOCIAL_QUEUE_PREFIX', 'bull'),
  API_RATE_PER_MIN: Math.max(1, num('API_RATE_PER_MIN', 120)),
  API_COUNTRY_HEADER: optional('API_COUNTRY_HEADER', 'cf-ipcountry').toLowerCase(),
  WEBHOOK_ALLOW_PRIVATE: !IS_PROD && bool('WEBHOOK_ALLOW_PRIVATE', false),
  WEBHOOK_BACKOFF_SCALE: IS_PROD ? 1 : Math.max(0, num('WEBHOOK_BACKOFF_SCALE', 1)),
  ENGAGE_KEEP_DAYS: num('ENGAGE_KEEP_DAYS', 30),
  ENGAGE_YT_SHARE: num('ENGAGE_YT_SHARE', 0.2),
  ENGAGE_RESERVE_UPLOADS: num('ENGAGE_RESERVE_UPLOADS', 2),
  ENGAGE_POLL_MIN: num('ENGAGE_POLL_MIN', 15),
  ALERT_YOUTUBE_DAILY_UNITS: num('ALERT_YOUTUBE_DAILY_UNITS', 3000),
  ALERT_YOUTUBE_POLL_MS: num('ALERT_YOUTUBE_POLL_MS', 30_000),

  GOOGLE_CLIENT_ID: IS_PROD ? required('GOOGLE_CLIENT_ID') : optional('GOOGLE_CLIENT_ID', ''),
  GITHUB_CLIENT_ID: optional('GITHUB_CLIENT_ID', ''),
  GITHUB_CLIENT_SECRET: optional('GITHUB_CLIENT_SECRET', ''),

  TRANSCRIPTION_API_URL: optional('TRANSCRIPTION_API_URL', 'http://localhost:5002'),
  TRANSCRIPTION_WEBHOOK_SECRET: IS_PROD ? required('TRANSCRIPTION_WEBHOOK_SECRET') : optional('TRANSCRIPTION_WEBHOOK_SECRET', ''),
  TRANSLATION_SERVICE_URL: optional('TRANSLATION_SERVICE_URL', 'http://localhost:5003'),
  TRANSLATION_HEALTH_URL: optional('TRANSLATION_HEALTH_URL', 'http://localhost:5003/health'),
  TTS_SERVICE_URL: optional('TTS_SERVICE_URL', 'http://localhost:5001'),
  TRANSCRIBE_PROVIDER: optional('TRANSCRIBE_PROVIDER', 'local'),
  TRANSLATE_PROVIDER: optional('TRANSLATE_PROVIDER', 'local-dev'),
  TTS_PROVIDER: optional('TTS_PROVIDER', 'local-dev'),
  DEEPGRAM_API_KEY: optional('DEEPGRAM_API_KEY', ''),
  DEEPGRAM_MODEL: optional('DEEPGRAM_MODEL', 'nova-3'),
  ASSEMBLYAI_API_KEY: optional('ASSEMBLYAI_API_KEY', ''),
  ASSEMBLYAI_SPEECH_MODEL: optional('ASSEMBLYAI_SPEECH_MODEL', ''),
  OPENAI_API_KEY: optional('OPENAI_API_KEY', ''),
  OPENAI_TRANSCRIBE_MODEL: optional('OPENAI_TRANSCRIBE_MODEL', 'whisper-1'),
  DEEPL_API_KEY: optional('DEEPL_API_KEY', ''),
  GOOGLE_CLOUD_API_KEY: optional('GOOGLE_CLOUD_API_KEY', ''),
  ELEVENLABS_API_KEY: optional('ELEVENLABS_API_KEY', ''),
  ELEVENLABS_MODEL: optional('ELEVENLABS_MODEL', 'eleven_multilingual_v2'),
  AZURE_SPEECH_KEY: optional('AZURE_SPEECH_KEY', ''),
  AZURE_SPEECH_REGION: optional('AZURE_SPEECH_REGION', ''),
  TTS_VOICE_FEMALE: optional('TTS_VOICE_FEMALE', ''),
  TTS_VOICE_MALE: optional('TTS_VOICE_MALE', ''),
  ENHANCE_PROVIDER: optional('ENHANCE_PROVIDER', 'local'),
  AUPHONIC_API_KEY: optional('AUPHONIC_API_KEY', ''),
  AVATAR_PROVIDER: optional('AVATAR_PROVIDER', 'none'),
  TAVUS_API_KEY: optional('TAVUS_API_KEY', ''),
  ANTHROPIC_API_KEY: optional('ANTHROPIC_API_KEY', ''),
  STRIPE_SECRET_KEY: optional('STRIPE_SECRET_KEY', ''),
  STRIPE_WEBHOOK_SECRET: optional('STRIPE_WEBHOOK_SECRET', ''),
  STRIPE_PRICE_CREATOR_MONTHLY: optional('STRIPE_PRICE_CREATOR_MONTHLY', ''),
  STRIPE_PRICE_CREATOR_YEARLY: optional('STRIPE_PRICE_CREATOR_YEARLY', ''),
  STRIPE_PRICE_PRO_MONTHLY: optional('STRIPE_PRICE_PRO_MONTHLY', ''),
  STRIPE_PRICE_PRO_YEARLY: optional('STRIPE_PRICE_PRO_YEARLY', ''),
  STRIPE_PRICE_BUSINESS_MONTHLY: optional('STRIPE_PRICE_BUSINESS_MONTHLY', ''),
  STRIPE_PRICE_BUSINESS_YEARLY: optional('STRIPE_PRICE_BUSINESS_YEARLY', ''),
  STRIPE_PORTAL_CONFIG: optional('STRIPE_PORTAL_CONFIG', ''),
  STRIPE_TRIAL_DAYS: Math.max(0, Math.floor(num('STRIPE_TRIAL_DAYS', 0))),
  BILLING_GRACE_DAYS: Math.max(0, num('BILLING_GRACE_DAYS', 7)),
  STRIPE_CONNECT_WEBHOOK_SECRET: optional('STRIPE_CONNECT_WEBHOOK_SECRET', ''),
  TICKET_FEE_PERCENT: Math.min(50, Math.max(0, num('TICKET_FEE_PERCENT', 5))),
  STRIPE_API_VERSION: optional('STRIPE_API_VERSION', '2026-11-18.endive'),

  ADMIN_USER_ID: optional('ADMIN_USER_ID', ''),
  CHUNK_RETENTION_DAYS: num('CHUNK_RETENTION_DAYS', 30),
};
