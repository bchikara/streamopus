import { IS_PROD } from './mode';
import { bool, num, optional } from '../envReaders';

/** Social platforms, stream chat, meeting tools, public API. One part of config/env.ts (the DEPLOY.md table group of the same name). */
export interface SocialEnv {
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
  /** Posts one worker publishes at once (uploads and status checks). Each platform's own cap still applies on top (services/social/publishSlots.ts: one upload per connected account, a per-platform ceiling, YouTube's daily quota, TikTok's and Meta's daily posting caps). */
  SOCIAL_PUBLISH_CONCURRENCY: number;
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
  /** Share of YouTube's daily quota the daily competitor read may spend (0..1); it also keeps ENGAGE_RESERVE_UPLOADS uploads' worth free. */
  COMPETITOR_YT_SHARE: number;
  /** Optional YouTube Data API key for reading public channel numbers when a workspace has no connected YouTube channel (competitors). */
  YOUTUBE_PUBLIC_API_KEY: string;
}

export const socialEnv: SocialEnv = {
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
  SOCIAL_PUBLISH_CONCURRENCY: Math.min(64, Math.max(1, Math.floor(num('SOCIAL_PUBLISH_CONCURRENCY', 8)))),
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
  COMPETITOR_YT_SHARE: Math.min(1, Math.max(0, num('COMPETITOR_YT_SHARE', 0.05))),
  YOUTUBE_PUBLIC_API_KEY: optional('YOUTUBE_PUBLIC_API_KEY', ''),
};
