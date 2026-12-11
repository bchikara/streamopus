import dotenv from 'dotenv';
import path from 'path';
dotenv.config();

import { packOrigin } from '../utils/packOrigin';
import { bool, cookieDomain, emailMode, nodeEnv, num, optional, processRole, required, type EmailMode, type NodeEnv, type ProcessRole } from './envReaders';
export type { ProcessRole } from './envReaders';

interface Env {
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

  /** Signs sign-in tokens (and keys the monitoring hashes). Random, 32+ bytes, never reused. */
  JWT_SECRET: string;
  /** Still required although unused since rotating refresh tokens; set a random value. */
  JWT_REFRESH_SECRET: string;
  /** Access token lifetime. */
  JWT_EXPIRE: string;
  /** Refresh token lifetime. */
  JWT_REFRESH_EXPIRE: string;

  /** The web app origin, exactly (https://app.example.com): CORS, socket origin check, links in emails. */
  FRONTEND_URL: string;
  /** Parent domain the sign-in cookie is shared on when the app and API are sibling hosts (.cue.example for app. and api.); empty = API host only. Must contain FRONTEND_URL and PUBLIC_API_URL. */
  COOKIE_DOMAIN: string;
  /** Show pack content origin (docs/THEME_PACKS.md 5): imported pack files are served only from here, on a registrable domain of its own (cuepack-usercontent.net), never a subdomain of the app. Production: https and not the app's domain (refused at start-up). Dev: http://127.0.0.1:<PACK_CONTENT_PORT>, a different site from localhost. */
  PACK_CONTENT_ORIGIN: string;
  /** Port this process serves the pack origin on (services/packs/origin.ts); 0 = not here (production runs dist/packOrigin.js on its own host). */
  PACK_CONTENT_PORT: number;
  /** Extra origins allowed to frame pack content (space-separated), besides FRONTEND_URL: the address the stream renderer opens, when it differs. */
  PACK_FRAME_ANCESTORS: string;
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
  /** LiveKit project key (LiveKit Cloud or the self-hosted livekit.yaml keys). Dev default devkey. */
  LIVEKIT_API_KEY: string;
  /** LiveKit project secret. Dev default secret. */
  LIVEKIT_API_SECRET: string;
  /** LiveKit address browsers connect to (wss://<project>.livekit.cloud or wss://lk.example.com). */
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
  /** Headless Chromium for export layers; empty uses Playwright's chromium-headless-shell (in the image). */
  EXPORT_BROWSER_PATH: string;
  /** The Python with numpy and OpenCV that finds people for Keep in frame (assets/subject/detect.py). */
  SUBJECT_PYTHON: string;
  /** Clip detection also listens and looks (laughter, loud moments, movement; services/avSignals). Off: transcript only. */
  CLIP_AV_SIGNALS: boolean;
  /** JSON of points per sound/picture signal, e.g. {"laughter":14,"motion":0} (utils/clipAvScore DEFAULT_AV_WEIGHTS). Empty: the defaults. */
  CLIP_AV_WEIGHTS: string;
  /** Where export workers load the layer page (frontend /export-layer); empty uses FRONTEND_URL. */
  EXPORT_LAYER_URL: string;
  /** Time an export waits for a layer page to load. */
  EXPORT_OVERLAY_LOAD_MS: number;
  /** SMTP user (with EMAIL_SMTP_HOST; empty host = Gmail). */
  EMAIL_USER: string;
  /** SMTP password or provider token. */
  EMAIL_APP_PASSWORD: string;
  /** From address (on the domain with SPF/DKIM). */
  EMAIL_FROM: string;
  /** 'send' mails through SMTP; 'outbox' writes each message as a JSON file to EMAIL_OUTBOX_DIR and sends nothing (dev, checks, e2e). */
  EMAIL_MODE: EmailMode;
  /** Outbox mode only: where emails are written instead of sent. */
  EMAIL_OUTBOX_DIR: string;
  /** SMTP host of the sending provider (Postmark, SES, Resend...). Empty: Gmail with EMAIL_USER / EMAIL_APP_PASSWORD (dev only; docs/EMAILS.md). */
  EMAIL_SMTP_HOST: string;
  /** SMTP port (587 STARTTLS). */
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
  /** TEST ONLY: every publishing platform is answered by the in-process fake (services/social/stub/), with stub app credentials. Never honoured in production. */
  SOCIAL_STUB: boolean;
  /** TEST ONLY: multiplies the publish retry waits (e2e uses a tiny value). Always 1 in production. */
  SOCIAL_RETRY_SCALE: number;
  /** Days before a connection to a platform ends that its people are warned to reconnect. */
  SOCIAL_EXPIRY_WARN_DAYS: number;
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

  /** Google sign-in web client id (same value as the frontend NEXT_PUBLIC_GOOGLE_CLIENT_ID). */
  GOOGLE_CLIENT_ID: string;
  /** GitHub sign-in (not wired in the app yet). */
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;

  /** TRANSCRIBE_PROVIDER=local: the transcription service (needs the same temp folder as this process, docs/DEPLOY.md). */
  TRANSCRIPTION_API_URL: string;
  /** Time limit of one transcription request, ms; 0 = each provider's own (10 min, AssemblyAI's polling an hour). */
  TRANSCRIBE_TIMEOUT_MS: number;
  /** Shared with the transcription service for its progress calls (/api/transcription/progress). */
  TRANSCRIPTION_WEBHOOK_SECRET: string;
  /** TRANSLATE_PROVIDER=local-dev only (refused in production). */
  TRANSLATION_SERVICE_URL: string;
  /** Health address of TRANSLATION_SERVICE_URL. */
  TRANSLATION_HEALTH_URL: string;
  /** TTS_PROVIDER=local-dev only (refused in production). */
  TTS_SERVICE_URL: string;
  /** Shared secret for the local Python services (transcription, translation, voices), sent as X-Cue-Service-Secret; they refuse calls without it in production. */
  AI_SERVICE_SECRET: string;
  /** AI providers (services/aiProviders/, docs/AI_PROVIDERS.md). Which one runs each feature; a missing key keeps that feature in its "not set up" state. In production `local-dev` translation and TTS are refused (licences). */
  TRANSCRIBE_PROVIDER: string;
  /** local-dev (dev only) | deepl | google-cloud (docs/AI_PROVIDERS.md). */
  TRANSLATE_PROVIDER: string;
  /** local-dev (dev only) | elevenlabs | azure | google. */
  TTS_PROVIDER: string;
  /** TRANSCRIBE_PROVIDER=deepgram. */
  DEEPGRAM_API_KEY: string;
  /** Deepgram model. */
  DEEPGRAM_MODEL: string;
  /** TRANSCRIBE_PROVIDER=assemblyai. */
  ASSEMBLYAI_API_KEY: string;
  /** AssemblyAI model; empty = its default. */
  ASSEMBLYAI_SPEECH_MODEL: string;
  /** TRANSCRIBE_PROVIDER=openai. */
  OPENAI_API_KEY: string;
  /** OpenAI transcription model. */
  OPENAI_TRANSCRIBE_MODEL: string;
  /** TRANSLATE_PROVIDER=deepl. */
  DEEPL_API_KEY: string;
  /** TRANSLATE_PROVIDER=google-cloud or TTS_PROVIDER=google. */
  GOOGLE_CLOUD_API_KEY: string;
  /** TTS_PROVIDER=elevenlabs. */
  ELEVENLABS_API_KEY: string;
  /** ElevenLabs model. */
  ELEVENLABS_MODEL: string;
  /** TTS_PROVIDER=azure, with AZURE_SPEECH_REGION. */
  AZURE_SPEECH_KEY: string;
  /** Azure Speech region. */
  AZURE_SPEECH_REGION: string;
  /** Hosted voice id used for the "female" voice; empty = provider default. */
  TTS_VOICE_FEMALE: string;
  /** Hosted voice id used for the "male" voice; empty = provider default. */
  TTS_VOICE_MALE: string;
  /** Audio enhance (services/audioEnhance/): `local` (ffmpeg here, default) or `auphonic` with AUPHONIC_API_KEY. */
  ENHANCE_PROVIDER: string;
  /** ENHANCE_PROVIDER=auphonic. */
  AUPHONIC_API_KEY: string;
  /** AI avatar video (services/aiAvatar/): `none` (default, off) or `tavus` with TAVUS_API_KEY. */
  AVATAR_PROVIDER: string;
  /** AVATAR_PROVIDER=tavus. */
  TAVUS_API_KEY: string;
  /** Anthropic API key for AI writing (titles, descriptions, tags). Empty keeps those features off (503). */
  ANTHROPIC_API_KEY: string;
  /** Stripe billing (config/billing.ts). Without the secret key, the webhook secret and at least one price, payments are "not set up": everyone stays on their current plan and the Billing page says so. */
  STRIPE_SECRET_KEY: string;
  /** Signing secret of the billing webhook <API>/api/billing/webhook. */
  STRIPE_WEBHOOK_SECRET: string;
  /** Price ids (price_...) per paid plan and interval, these six; an empty one is simply not offered. */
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
  /** TEST ONLY: billing runs against the in-process fake Stripe (services/billing/stub/) with stub keys and prices. Never honoured in production. */
  BILLING_STUB: boolean;
  /** Creators selling webinar tickets (config/payments.ts): signing secret of the Connect webhook endpoint (events from connected accounts). With STRIPE_SECRET_KEY, selling is "set up"; without either it is off. */
  STRIPE_CONNECT_WEBHOOK_SECRET: string;
  /** Cue's fee on each ticket, in percent (owner decision; PRODUCT_VISION says 5). */
  TICKET_FEE_PERCENT: number;
  /** Stripe-Version sent on the v2 Accounts calls (v1 calls use the account's pinned version). */
  STRIPE_API_VERSION: string;

  /** The one account that may open Bull Board (/admin/queues) and the staff inbox. */
  ADMIN_USER_ID: string;
  /** Days old upload chunks are kept. */
  CHUNK_RETENTION_DAYS: number;
}
const NODE_ENV = nodeEnv();
const IS_PROD = NODE_ENV === 'production';
export const env: Env = {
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

  JWT_SECRET: required('JWT_SECRET'),
  JWT_REFRESH_SECRET: required('JWT_REFRESH_SECRET'),
  JWT_EXPIRE: optional('JWT_EXPIRE', '15m'),
  JWT_REFRESH_EXPIRE: optional('JWT_REFRESH_EXPIRE', '30d'),

  FRONTEND_URL: optional('FRONTEND_URL', 'http://localhost:3000'),
  COOKIE_DOMAIN: cookieDomain(optional('COOKIE_DOMAIN', ''), IS_PROD),
  PACK_CONTENT_ORIGIN: packOrigin(optional('PACK_CONTENT_ORIGIN', IS_PROD ? '' : 'http://127.0.0.1:5090'), optional('FRONTEND_URL', 'http://localhost:3000'), IS_PROD),
  PACK_CONTENT_PORT: Math.max(0, Math.floor(num('PACK_CONTENT_PORT', 0))),
  PACK_FRAME_ANCESTORS: optional('PACK_FRAME_ANCESTORS', ''),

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
  EMAIL_MODE: emailMode(NODE_ENV),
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
  SOCIAL_STUB: !IS_PROD && bool('SOCIAL_STUB', false),
  SOCIAL_RETRY_SCALE: IS_PROD ? 1 : Math.max(0, num('SOCIAL_RETRY_SCALE', 1)),
  SOCIAL_EXPIRY_WARN_DAYS: Math.min(30, Math.max(1, num('SOCIAL_EXPIRY_WARN_DAYS', 7))),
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
  TRANSCRIBE_TIMEOUT_MS: num('TRANSCRIBE_TIMEOUT_MS', 0),
  TRANSCRIPTION_WEBHOOK_SECRET: IS_PROD ? required('TRANSCRIPTION_WEBHOOK_SECRET') : optional('TRANSCRIPTION_WEBHOOK_SECRET', ''),
  TRANSLATION_SERVICE_URL: optional('TRANSLATION_SERVICE_URL', 'http://localhost:5003'),
  TRANSLATION_HEALTH_URL: optional('TRANSLATION_HEALTH_URL', 'http://localhost:5003/health'),
  TTS_SERVICE_URL: optional('TTS_SERVICE_URL', 'http://localhost:5001'),
  AI_SERVICE_SECRET: optional('AI_SERVICE_SECRET', ''),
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
  BILLING_STUB: !IS_PROD && bool('BILLING_STUB', false),
  STRIPE_CONNECT_WEBHOOK_SECRET: optional('STRIPE_CONNECT_WEBHOOK_SECRET', ''),
  TICKET_FEE_PERCENT: Math.min(50, Math.max(0, num('TICKET_FEE_PERCENT', 5))),
  STRIPE_API_VERSION: optional('STRIPE_API_VERSION', '2026-11-18.endive'),

  ADMIN_USER_ID: optional('ADMIN_USER_ID', ''),
  CHUNK_RETENTION_DAYS: num('CHUNK_RETENTION_DAYS', 30),
};
