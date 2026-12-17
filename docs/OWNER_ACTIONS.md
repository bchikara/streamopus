# Owner actions before launch (2027-01-31)

Written 2026-12-01. One list of everything only the owner can do, decide or ask the lawyer before Cue launches. It pulls together the "owner" notes that each feature branch left in `STATE.md`, `docs/LAUNCH_PLAN.md`, `backend/CLAUDE.md`, `backend/.env.example`, the legal docs and the code's `OWNER-CONFIRM` comments.

How to read it:
- Sections run from the longest wait to the shortest. Start section 1 first; most of it waits on other companies.
- **Unlocks** = what stays off or limited until it is done. Every feature without its key shows a calm "not set up on this server yet" line; nothing breaks.
- **Tracked** = where the detail lives. `A3`, `B2` and so on are rows in `docs/LAUNCH_PLAN.md` section 2.
- `<API>` = the API's public https address (`PUBLIC_API_URL`), for example `https://api.yourdomain.com`. `<APP>` = the web app's address (`FRONTEND_URL`).
- Everything below is merged into `redesign-foundation` as of 2026-12-01 (3c4b45efa): the social engine (composer, scheduler, Engager, Publisher autopilot, post results, Meta/LinkedIn/X adapters) and keeping stream keys on the server. Branch names in older notes are history only.
- Nothing below has been run against a real platform account. Approvals unlock the code; a real test still follows (section 5).

---

## 1. Platform app registrations and reviews (weeks)

Most reviews ask for a live domain, public privacy and terms pages, and a screen recording of the feature working. Do the first item before submitting any review.

- [ ] **1.1 Domain, DNS and public legal pages.** Buy the domain, put DNS on Cloudflare, plan names (app, api, lk, turn, media, staging). Privacy and terms pages must be live on it (still DRAFT until the lawyer signs off, section 4).
  - Unlocks: every review below; Google consent screen URLs. Tracked: A1, A2.

- [ ] **1.2 Google Cloud project for YouTube: OAuth client, consent screen, sensitive-scope verification.** Enable YouTube Data API v3 (and YouTube Analytics API for post results). Create a web OAuth client; set `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`.
  - Redirect URI: `<API>/api/social/oauth/youtube/callback`
  - Scopes the code asks for (`backend/src/services/social/oauth.ts PURPOSE_SCOPES`):
    - `youtube.upload`, `youtube.readonly`: publish videos and clips.
    - `youtube.force-ssl`: go live by signing in (creates and ends the broadcast); the Engager's comment inbox and replies; replying in combined stream chat (not built yet, needs this scope).
    - `yt-analytics.readonly`: watch time and shares in Publish > Results. Existing connections must reconnect once it is added.
  - Submit all four scopes in one verification so users see one consent screen. Verification is about 3-5 business days per LAUNCH_PLAN A3; confirm on Google's side.
  - Unlocks: YouTube publishing, Publisher drafts to YouTube, sign-in go live, YouTube alert source (uses the same connected channel), stream chat from YouTube, Engager, Results. Tracked: A3; STATE 2026-11-30 `stream-oauth-connect`; branch STATE entries.

- [ ] **1.3 YouTube API compliance audit and quota increase.** Until the audit passes, every upload is private (the code forces it). The default quota is 10,000 units a day for the whole server, and one upload costs about 1,660 (1,600 + thumbnail + overhead, `services/social/quota.ts`), so roughly six uploads a day across all users before alerts, chat, comments and results take their share (see 3.10). Ask for an increase in the same audit.
  - Then set `YOUTUBE_AUDITED=1` and raise `YOUTUBE_DAILY_QUOTA` to the granted number.
  - Lead time 2-6 weeks. Unlocks: public and unlisted YouTube posts, scheduled public posts (`publishAt`), more than a handful of uploads a day. Tracked: A3.

- [ ] **1.4 TikTok developer app and Content Posting API audit.** Set `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`.
  - Redirect URI: `<API>/api/social/oauth/tiktok/callback`
  - Scopes: `user.info.basic`, `video.upload`, `video.publish`; plus `video.list` for post results (needs app review).
  - Needs a demo video. Until the audit passes, posts go to the creator's TikTok inbox as drafts or "only me"; then set `TIKTOK_AUDITED=1`.
  - Lead time 2-6 weeks. Unlocks: TikTok posting, TikTok results. Tracked: A4.

- [ ] **1.5 Meta Business Verification.** Start now; App Review cannot finish without it. Days to weeks. Tracked: A5.

- [ ] **1.6 Meta app and App Review (Instagram Reels, Facebook Pages).** One Meta app for both; set `META_APP_ID`, `META_APP_SECRET`.
  - Redirect URIs: `<API>/api/social/oauth/instagram/callback` and `<API>/api/social/oauth/facebook/callback`
  - Permissions to submit (`backend/src/services/social/metaOAuth.ts`, marked OWNER-CONFIRM):
    - Publishing, Instagram: `instagram_basic`, `instagram_content_publish`, `pages_show_list`, `pages_read_engagement`, `business_management`
    - Publishing, Facebook: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management`
    - Comments (Engager): `instagram_manage_comments`; `pages_read_user_content`, `pages_manage_engagement`
    - Post results (Publish > Results, asked only when someone presses Allow results; `metaOAuth.ts META_ANALYTICS_SCOPES`): `instagram_manage_insights` (Reel views, reach, shares, saves, watch time); `read_insights` (Facebook video/Reel views, reach, watch time, shares). Likes and comments are read with the publishing permissions and show without these.
  - Facebook Login for Business: if you create a configuration, put its id in `META_CONFIG_ID`, and the configuration must include every permission above, comments and insights too (it replaces the scope list). Empty = the code sends the scopes itself.
  - Results facts not verified live (OWNER-CONFIRM in `services/social/metrics/instagramMetrics.ts`, `facebookMetrics.ts`): the Instagram `views` metric name on Graph v23 (it replaced `plays`), and the Facebook `video_insights` names for feed videos and Reels. Check them against a real account before launch.
  - Until review passes only people with a role on the app can connect; then set `META_APP_REVIEWED=1`.
  - Decide Instagram Login (no Page needed) or Facebook Login (Page link needed); the help guide hedges until you do (`frontend/lib/help/guidesAccounts.ts`).
  - Need a Business or Creator Instagram test account. Facebook Live by sign-in is not built, so `publish_video` is not needed yet (LAUNCH_PLAN A5 lists it; confirm).
  - Lead time 2-6 weeks plus verification; likely after launch. Unlocks: Instagram and Facebook posting, comments and post results. Tracked: A5; backend/CLAUDE.md "Engager", "Post results".

- [ ] **1.7 LinkedIn app and Community Management API.** Products: Share on LinkedIn and Sign In with LinkedIn using OpenID Connect (self-serve per `services/social/config.ts`, OWNER-CONFIRM). Set `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`.
  - Redirect URI: `<API>/api/social/oauth/linkedin/callback`
  - Scopes: `openid`, `profile`, `w_member_social` (personal profile). With Company Pages: also `w_organization_social`, `r_organization_admin`, which need Community Management API approval; then set `LINKEDIN_ORG_POSTING=1`.
  - Check `LINKEDIN_API_VERSION` (202510) is still supported when you create the app.
  - Post results also need the Community Management API: `r_member_postAnalytics` (your own posts: impressions, members reached, reactions, comments, reposts) and, with Company Pages, `r_organization_social` (page post statistics incl. clicks). LinkedIn gives no video views. Once approved set `LINKEDIN_POST_ANALYTICS=1`; until then Results says LinkedIn results wait for that approval and never asks for the scopes (LinkedIn would refuse the whole sign-in).
  - Lead time weeks to months, may be refused. Post-launch is acceptable. Unlocks: LinkedIn posting (profile now, Company Pages after approval) and LinkedIn results (after approval). Tracked: A6.

- [ ] **1.8 X developer app and a paid API plan.** OAuth 2.0 confidential client; set `X_CLIENT_ID`, `X_CLIENT_SECRET`.
  - Redirect URI: `<API>/api/social/oauth/x/callback`
  - Scopes: `tweet.read`, `tweet.write`, `users.read`, `media.write`, `offline.access`
  - Posting with media needs a paid or pay-per-use plan (LAUNCH_PLAN B8 estimates about $200 a month or more; confirm current pricing). Money decision; post-launch is acceptable.
  - Post results read `GET /2/tweets` with the same scopes (public metrics, video views, and link/profile clicks for posts under 30 days). The free plan cannot read posts: Results then says a paid X API plan is needed and shows no X numbers. Check the plan's read limits per 15 minutes (Cue waits for `x-rate-limit-reset`).
  - Unlocks: X posting and X results. Tracked: B8.

- [ ] **1.9 Twitch developer app.** Set `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`. Minutes of work.
  - Redirect URIs today (two; a follow-up will merge them into one, STATE 2026-11-30 `show-event-sources`):
    - `<API>/api/social/oauth/twitch/callback` (go live by signing in: `channel:read:stream_key`, `channel:manage:broadcast`)
    - `<API>/api/alert-sources/oauth/twitch/callback` (alerts: `moderator:read:followers`, `channel:read:subscriptions`, `bits:read`)
  - Unlocks: going live on Twitch without pasting a key; follows, subs and bits on the alert line. Stream chat reads Twitch anonymously; replies would need a `chat:edit` login (not built). Tracked: B7.

- [ ] **1.10 Linear OAuth app.** Set `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET`.
  - Redirect URI: `<API>/api/connectors/oauth/linear/callback`. Scopes: `read`, `write`.
  - Unlocks: meeting follow-up work makes Linear issues. Tracked: STATE 2026-11-30 `mtg-agent-actions`.

- [ ] **1.11 Slack app.** Set `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`.
  - Redirect URI: `<API>/api/connectors/oauth/slack/callback`. Scope: `incoming-webhook` only (the person picks one channel).
  - So that other companies' workspaces can install it, the app must be distributed publicly; decide whether to also list it in the Slack Marketplace (its own review; confirm Slack's current rules).
  - Unlocks: meeting recap to Slack. Tracked: STATE 2026-11-30 `mtg-agent-actions`.

- [ ] **1.12 Google sign-in (production client) and Drive import.** Production web client on the real domain with basic scopes and brand verification; `GOOGLE_CLIENT_ID` (backend, required in production) and `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (frontend). It uses Google Identity Services in the page, so register `<APP>` as an authorized JavaScript origin (confirm in `frontend` sign-in code).
  - Drive import: add `drive.file` to this consent screen and create a browser API key restricted to your site and the Picker API (`GOOGLE_PICKER_API_KEY`).
  - Days. Unlocks: Google sign-in (production start fails without the id), import from Google Drive. Tracked: A7; OPEN_QUESTIONS 11 (Limited Use statement).

- [ ] **1.13 GitHub OAuth app (only if GitHub sign-in is offered).** Callback `<APP>/oauth/github/callback`; `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`. Tracked: LAUNCH_PLAN 2.5.

- [ ] **1.14 Dropbox app (Chooser).** Add your site under Chooser/Saver domains; `DROPBOX_APP_KEY`. Unlocks: import from Dropbox. Tracked: backend/.env.example.

- [ ] **1.15 Google Calendar: OAuth client and Google verification (sensitive scope, weeks).** Set `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` (a web client; it can be the same Google Cloud project and client as YouTube, so one verification covers both, but it must list the redirect below).
  - Redirect URI: `<API>/api/connectors/oauth/google-calendar/callback`. Scopes: `openid`, `email`, `https://www.googleapis.com/auth/calendar.events` (asked only when someone connects Calendar, with incremental consent).
  - `calendar.events` is a **sensitive** scope: until Google verifies the app (OAuth consent screen in production, privacy policy and home page on the verified domain, a demo video of the connect and of drafting the next meeting, a written reason for the scope), only up to 100 test users added on the consent screen can connect, and they see the "unverified app" screen. Start this early; it is usually several weeks. Not a restricted scope, so no security assessment.
  - Unlocks: "Draft the next meeting" on a meeting's Follow-up work (tentative event on the host's primary calendar, attendees from the meeting who have an email, no invites sent). Tracked: backend/CLAUDE.md "Meeting agent actions".

- [ ] **1.16 Atlassian (Jira) OAuth 2.0 (3LO) app.** Set `JIRA_CLIENT_ID`, `JIRA_CLIENT_SECRET` (developer.atlassian.com > Developer console > OAuth 2.0 integration).
  - Callback URL: `<API>/api/connectors/oauth/jira/callback`. Permissions: Jira API `read:jira-work`, `write:jira-work`; User identity API `read:me`. Cue also asks for `offline_access` (refresh tokens).
  - To let people outside your own Atlassian site connect, turn on Distribution (sharing) for the app and fill in its vendor, privacy and personal-data declarations. Atlassian has no revoke endpoint for 3LO tokens: Cue forgets them on disconnect and Settings tells people to remove Cue under Connected apps.
  - Unlocks: action items as Jira issues. Tracked: backend/CLAUDE.md "Meeting agent actions".

- [ ] **1.17 Asana OAuth app.** Set `ASANA_CLIENT_ID`, `ASANA_CLIENT_SECRET` (Asana developer console > My apps).
  - Redirect URL: `<API>/api/connectors/oauth/asana/callback`. Turn on the scopes `tasks:read`, `tasks:write`, `projects:read`, `workspaces:read`, `users:read` (Cue asks for exactly these; confirm the names against the console, OWNER-CONFIRM in `backend/src/services/connectors/asanaApi.ts`).
  - Make the app available to other workspaces (distribution settings) before launch. Confirm that the task `external` field (Cue's duplicate guard) is still available to OAuth apps.
  - Unlocks: action items as Asana tasks. Tracked: backend/CLAUDE.md "Meeting agent actions".

- [ ] **1.18 Notion public integration.** Set `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET` (notion.so/my-integrations > New integration > Public).
  - Redirect URI: `<API>/api/connectors/oauth/notion/callback`. Capabilities: Read content and Insert content (no comments, no user emails). Public integrations need a company name, website, privacy policy and terms URLs and a support email.
  - People choose which pages and databases Cue sees on Notion's own page while connecting. Optional later: Notion's integration gallery listing (its own review).
  - Unlocks: the meeting recap added to a Notion page or database. Tracked: backend/CLAUDE.md "Meeting agent actions".
- [ ] **1.19 HubSpot public app (webinar CRM sync).** Set `HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET` (developers.hubspot.com > Apps > Create app > Auth). Settings live in `backend/src/config/crmEnv.ts` (env.ts is at its size limit), not in the generated DEPLOY.md table.
  - Redirect URI: `<API>/api/crm/oauth/hubspot/callback`. Scopes: `crm.objects.contacts.read`, `crm.objects.contacts.write`, `crm.schemas.contacts.write` (Cue makes four contact properties `cue_webinar_*` once per portal). A public app used by more than 25 portals needs HubSpot's marketplace review only if listed; unlisted apps work without it.
  - Without it: HubSpot reads "HubSpot sync is coming soon to Cue." on the webinar page. Tracked: backend/CLAUDE.md "Webinar pages, forms and CRM sync".
- [ ] **1.20 Salesforce connected app (webinar CRM sync).** Set `SALESFORCE_CLIENT_ID` (consumer key), `SALESFORCE_CLIENT_SECRET`; `SALESFORCE_LOGIN_URL=https://test.salesforce.com` only to test against a sandbox.
  - Setup > App Manager > New Connected App: OAuth on, callback `<API>/api/crm/oauth/salesforce/callback`, scopes "Manage user data via APIs (api)" and "Perform requests at any time (refresh_token, offline_access)", PKCE required, "Require secret for web server flow" on. Registrants become Leads (LeadSource Webinar); orgs that require extra Lead fields by validation rule will refuse them (the host sees the reason and can map a question to the field).
  - Without it: Salesforce reads "coming soon". Mailchimp needs no owner action (each host pastes their own API key); `CRM_MAILCHIMP=false` turns it off.

---

## 2. Keys and accounts (days)

Each line: what to create, the env vars, and what stays off without it.

- [ ] **2.1 Hosting choice and accounts.** One decision, then accounts: frontend, API (2 instances), workers, LiveKit Cloud (or self-host), MediaMTX, Mongo Atlas, managed Redis with `noeviction`. Default recommendation in LAUNCH_PLAN 2.4. Decide with 3.18 (EU residency).
  - Env: `MONGODB_URI`, `REDIS_HOST`/`REDIS_PORT` (+ password/TLS), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_WS_URL`, `EGRESS_TEMPLATE_URL`, `PUBLIC_API_URL`, `FRONTEND_URL`, `TRUST_PROXY`, `NEXT_PUBLIC_API_URL`.
  - Unlocks: staging (Wed 2026-12-16) and everything after. Tracked: B1.

- [ ] **2.2 Anthropic API key with a monthly spend limit.** `ANTHROPIC_API_KEY`. Also confirm the account's data-use settings and DPA (needed for the "not used to train AI" line, OPEN_QUESTIONS 12).
  - Without it: AI writing (titles, descriptions, tags, hooks, chapters), AI moment scoring, show notes/blog/newsletter/threads, meeting notes "Write with AI", assistant AI answers, memory facts by AI, follow-up drafts, Engager reply drafts (branch) and Publisher post words (branch) fall back to rules or say "not set up". Minutes of work. Tracked: B3.

- [ ] **2.3 Speech-to-text provider.** CPU Whisper `small` is too weak for launch. Recommended: Deepgram (`TRANSCRIBE_PROVIDER=deepgram`, `DEEPGRAM_API_KEY`); alternatives AssemblyAI, OpenAI, or Whisper `large-v3` on a GPU host. Turn off vendor-side retention/training where offered.
  - Without it: transcripts, clips, captions and every AI feature built on them run on the weak local model. Tracked: B2; docs/AI_PROVIDERS.md.

- [ ] **2.4 Translation provider.** `TRANSLATE_PROVIDER=deepl` + `DEEPL_API_KEY` (recommended) or `google-cloud` + `GOOGLE_CLOUD_API_KEY`.
  - Without it in production: translation is off (the dev endpoint is refused). Tracked: B2.

- [ ] **2.5 AI voice provider.** `TTS_PROVIDER=azure` + `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION` (recommended), or `elevenlabs` + `ELEVENLABS_API_KEY`; optional `TTS_VOICE_FEMALE`/`TTS_VOICE_MALE`.
  - Without it in production: AI voices and dubbing are off (Coqui is non-commercial and refused). Tracked: B2.

- [ ] **2.6 Stripe activation, Stripe Tax and prices.** `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_{CREATOR,PRO,BUSINESS}_{MONTHLY,YEARLY}`, optional `STRIPE_PORTAL_CONFIG`, `STRIPE_TRIAL_DAYS`, `BILLING_GRACE_DAYS`. Point the Stripe webhook at `<API>/api/billing/webhook` (`backend/src/server.ts`).
  - Without it: "Paid plans are coming soon to Cue."; everyone stays on their plan. Test mode by Mon 2026-12-14, live by Fri 2027-01-08. Tracked: A9; decisions 3.1-3.2.

- [ ] **2.7 Email sending provider and DNS.** Postmark recommended (or SES, Resend). `EMAIL_SMTP_HOST`, `EMAIL_SMTP_PORT`, `EMAIL_USER`, `EMAIL_APP_PASSWORD`, `EMAIL_FROM`, `EMAIL_MESSAGE_ID_DOMAIN`, `EMAIL_WEBHOOK_SECRET` (bounces/complaints to `<API>/api/email/events`). DNS: SPF, DKIM, return-path, DMARC `p=none` first. Remove `EMAIL_MODE=outbox`.
  - Real mailboxes for `SUPPORT_EMAIL` and `CONTACT_INBOX` (empty contact inbox = the contact form says "not set up").
  - Without it: sign-up verification, invites and reminders go through Gmail (about 500 a day, no DKIM) or not at all. Reputation needs 2-4 weeks of warm-up. Tracked: A8; docs/EMAILS.md "Production setup".

- [ ] **2.8 Inbound email for support replies (Postmark inbound).** `SUPPORT_INBOUND_ADDRESS`, `SUPPORT_INBOUND_SECRET`; the provider posts to `<API>/api/support/inbound`.
  - Without it: people answer support only in the app, not by replying to the email. Tracked: B9.

- [ ] **2.9 Support staff list.** `SUPPORT_STAFF_IDS` (user ids, comma-separated) and `ADMIN_USER_ID` (also opens Bull Board). Optional outside help desk: `SUPPORT_HELPDESK_WEBHOOK_URL`, `SUPPORT_HELPDESK_SECRET`.
  - Without it: `/support/inbox` answers 404 for everyone. Tracked: B9.

- [ ] **2.10 PostHog project (region).** EU cloud is the default (`ANALYTICS_HOST=https://eu.i.posthog.com`); US or self-hosted also work. `ANALYTICS_KEY`. In PostHog: data retention 12 months or less, session replay and autocapture off.
  - Without it: no product analytics (activation and retention numbers). Tracked: LAUNCH_PLAN 2.3; docs/ANALYTICS.md "Owner decisions".

- [ ] **2.11 Sentry.** Organisation, backend and frontend projects; `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`; alert rules for new issues and spikes.
  - Without it: errors are only in logs. Tracked: B5; docs/OPS_MONITORING.md.

- [ ] **2.12 Uptime monitor and status page.** Watch `/health/live` and `/health/ready` per instance with the alert table in docs/OPS_MONITORING.md; route "page" alerts to your phone. Built-in `/status` works; an outside one (Instatus, Better Stack) via `NEXT_PUBLIC_STATUS_PAGE_URL`. Tracked: B6.

- [ ] **2.13 R2 buckets for production, staging and load test.** `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, optional `CDN_URL`. Lifecycle: abort incomplete multipart uploads after 8 days or more (not less), expire `backups/mongo/` after 35 days; bucket lock about 7 days on `uploads/`, `recordings/`, `exports/`; separate keys for the backup writer.
  - Without it: production does not start. Tracked: B4; docs/OPS_MONITORING.md "Media in R2".

- [ ] **2.14 Media server for test streams and the webinar watch page.** `TEST_STREAM_RTMP_URL`, `TEST_STREAM_PLAYER_URL`, `AUDIENCE_RTMP_URL`, `AUDIENCE_HLS_URL`; turn on MediaMTX `hlsVariant: lowLatency`.
  - Without it: no private test stream, no view-only webinar audience. Tracked: STATE 2026-11-27 `web-audience-mode`.

- [ ] **2.15 Server secrets, each generated separately.** `JWT_SECRET`, `JWT_REFRESH_SECRET`, `STREAM_KEY_SECRET`, `SOCIAL_TOKEN_SECRET` (platform tokens; else it reuses `STREAM_KEY_SECRET`), `WATCH_TOKEN_SECRET`, `PODCAST_STATS_SALT`, `TRANSCRIPTION_WEBHOOK_SECRET`, `SUPPORT_REPLY_KEY`. Store in the host's secret manager. `BACKUP_ENABLED=true` on exactly one worker. Unset `URL_IMPORT_ALLOW_PRIVATE` and `DEBUG`. Full list: LAUNCH_PLAN 2.5.

- [ ] **2.16 Podcast Index key.** Free at api.podcastindex.org/signup; `PODCASTINDEX_KEY`, `PODCASTINDEX_SECRET`.
  - Without it: the Distribution tab links to podcastindex.org/add instead of adding the feed in one click. Tracked: STATE 2026-11-30 podcast distribution.

- [ ] **2.17 Podcast directory accounts.** Apple Podcasts Connect and Spotify for Creators, for real submission tests. Post-launch acceptable. Tracked: B12.

- [ ] **2.18 Auphonic (optional).** `ENHANCE_PROVIDER=auphonic` + `AUPHONIC_API_KEY`. Local enhance is the default and fine for launch. Before switching it on, add Auphonic to the privacy policy's sub-processors with a DPA. Tracked: docs/AI_PROVIDERS.md; DATA_RETENTION "Enhanced audio" row.

- [ ] **2.20 Stripe Connect for creators selling tickets.** In the Stripe Dashboard: activate Connect, fill the platform profile (SaaS, creators sell to their own audience), branding, and add a Connect webhook endpoint `<API>/api/payments/webhook` listening to "Events on connected accounts": `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`, `account.updated`. Env: `STRIPE_CONNECT_WEBHOOK_SECRET` (with the existing `STRIPE_SECRET_KEY`; a restricted key is recommended), `TICKET_FEE_PERCENT` (3.21), `STRIPE_API_VERSION` (pin the version the account uses; check `account_links` still takes the body in `services/payments/stripeConnect.ts`). Test in a Stripe sandbox first (5.8).
  - Unlocks: Settings > Get paid, paid webinar tickets and paid replays. Tracked: backend/CLAUDE.md "Selling tickets".

- [ ] **2.19 Switches to flip when approvals land.** `YOUTUBE_AUDITED=1` (1.3), `TIKTOK_AUDITED=1` (1.4), `META_APP_REVIEWED=1` (1.6), `LINKEDIN_ORG_POSTING=1` (1.7), `LINKEDIN_POST_ANALYTICS=1` (1.7), raised `YOUTUBE_DAILY_QUOTA` (1.3). Per-platform launch decision on Fri 2027-01-22 (LAUNCH_PLAN week 8).

---

- [ ] **2.21 Stripe Connect events for tips and memberships.** On the same Connect webhook endpoint (2.20) also listen to `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed` (memberships; the checkout and charge events of 2.20 already cover tips). Optional env: `TIP_FEE_PERCENT`, `MEMBER_FEE_PERCENT` (3.25). `PAYMENTS_STUB` is test only and must never be set in production (the code ignores it there). Products and pay-per-view (3.26) use the same checkout and charge events (metadata kind `cue-product`); `invoice.paid` also records each membership payment for Settings > Revenue. Optional env: `PRODUCT_FEE_PERCENT`, `PRODUCT_FILE_MAX_MB`, `PRODUCT_DOWNLOAD_CAP`.
- [ ] **2.22 Custom domains for workspaces (adv-cdn-custom): DNS target, TLS and routing.** Built (backend/CLAUDE.md "White label and custom domains"); off until these are done. A workspace adds `live.acme.com`, adds a TXT record `_cue-verification.live.acme.com` and a CNAME `live.acme.com -> <target>`, and presses Check again.
  1. Pick the CNAME target, e.g. `domains.<cue domain>`, pointing (A/AAAA) at the edge proxy below. Set `CUSTOM_DOMAIN_TARGET=domains.<cue domain>` on the API, and `APP_HOSTS` to any of Cue's own hostnames that are not already FRONTEND_URL, PUBLIC_API_URL, PACK_CONTENT_ORIGIN or under COOKIE_DOMAIN (a load balancer's own name, for example). Once the target is set, the API refuses (421) every Host that is neither Cue's own nor a verified domain, so list every own hostname first.
  2. Set `NEXT_PUBLIC_APP_HOSTS` on the web app (comma-separated: Cue's own web hostnames, e.g. `app.<cue domain>,<cue domain>`) and rebuild it. Its middleware then serves only the public pages (register, watch, embed, tip, members, certificate) on a verified domain, and 404s sign-in, the dashboard and everything else there. The web server must reach the API at `API_INTERNAL_URL` (it asks `/api/custom-domains/resolve`).
  3. Routing on a custom host (the edge proxy): `/api/*` and `/socket.io/*` go to the API, everything else to the web app, with the Host header passed through unchanged (Caddy's `reverse_proxy` does this by default). On a custom host the API drops Cookie and Authorization and never sets a cookie; it serves only the public pages' own calls.
  4. TLS, option A, **Caddy on-demand TLS** (one small box, any number of domains):
     ```
     { on_demand_tls { ask http://api.internal:8000/api/custom-domains/tls-ask } }
     https:// {
       tls { on_demand }
       @api path /api/* /socket.io/*
       reverse_proxy @api api.internal:8000
       reverse_proxy web.internal:3000
     }
     ```
     The ask endpoint answers 200 only for a verified domain of a workspace still on the plan (404 otherwise), so nobody can make Caddy fetch certificates for names Cue does not serve. Keep `/api/custom-domains/*` reachable from the proxy (it is public, read-only, rate limited at 600 a minute per address). Caddy's certificate storage must be shared if there is more than one Caddy.
  5. TLS, option B, **Cloudflare for SaaS** (custom hostnames): make `domains.<cue domain>` the fallback origin, create a custom hostname per verified domain (Cloudflare API, `POST /zones/:zone/custom_hostnames`, HTTP or TXT validation) and delete it on removal. Not built: Cue does not call the Cloudflare API yet; with option B someone adds and removes hostnames by hand, or this becomes a small job hooked on `domain.verified` / `domain.removed`.
  6. Check: add a test domain on a Business workspace, verify, open `https://<domain>/register/<id>`, then remove it and see the page and the ask answer 404/421 at once.
  - Not built: apex domains (a CNAME cannot sit on `acme.com`; use a subdomain), several domains per workspace, re-checking DNS later (a domain stays verified until removed, as Vercel keeps it).
- [ ] **2.23 Stream delay relay host (stream-abr-delay-failover).** Stream delay is off until `STREAM_DELAY_INGEST_URL` is set (a delayed destination then cannot go live; the setup says so). To turn it on: add the `delay/` path to the production MediaMTX (done in `deploy/mediamtx/mediamtx.yml`: only the publish account reads it; everyone else never), set `STREAM_DELAY_INGEST_URL` (where egress pushes, e.g. `rtmp://<media host>:1935/delay`), `STREAM_DELAY_PULL_URL` (where the relay reads it back), `STREAM_DELAY_DIR` (disk: about delay x 6 Mbit/s per delayed destination, 90 MB at 120 s) and `STREAM_DELAY_MAX_RELAYS` (default 20 per API process). **Security: the relay runs ffmpeg that pushes to creator-supplied addresses, so run it like the egress worker: on an isolated host or container with egress firewall rules (out to the internet on RTMP/RTMPS ports only; nothing to the private network, the cloud metadata address or Cue's own services except MediaMTX).** The code also resolves each platform name once, refuses any private address and pins ffmpeg to the checked address (rtmps only to the platforms' own ingest hosts), but the firewall is the backstop. Today the relay runs inside the API processes; moving it to its own role/host is a follow-up (gap).

## 3. Product decisions (say yes, or change the default)

Each line shows what is built today. "Yes" needs no build work.

**Money**
- [ ] **3.1 Prices: Owner to set.** The draft numbers are in `backend/src/config/plans.ts` (Free $0, Creator $29, Pro $59, Business $99 a month, with their limits), and both the public pricing page and Settings now read them from the server (`GET /api/billing/plans`), so the page can no longer disagree with what Cue applies (check `frontend/lib/billing/__checks__/pricing-view.check.mjs`). Set the real numbers in plans.ts, then make the Stripe prices (2.6) match. Yearly prices are not in plans.ts: the pages say "yearly price shown at checkout" until you set the Stripe yearly prices (no "2 months free" claim is made any more). Enterprise from $299 was removed from the page (not a plan in plans.ts).
- [ ] **3.2 Free trial and refunds: Owner to confirm terms.** Built: `STRIPE_TRIAL_DAYS=0` (no trial; the pricing page promises a trial only when it is set above 0, and then a "trial ends in 3 days" email goes out), `BILLING_GRACE_DAYS=7` before a past-due account drops to Free. The refund policy page `/refunds` (`frontend/components/tape/legal-refunds.tsx`) carries draft terms marked "Owner to confirm terms": full refund of a first payment within 14 days, unused months of a yearly renewal within 14 days, mistakes always refunded. Confirm or change them, then remove the marker. Refunds are made by hand in the Stripe Dashboard today (no refund button in Cue).
- [ ] **3.3 Paid plans on at launch.** Recommended yes (LAUNCH_PLAN 4); fallback is Free only with caps on. Plan caps are enforced in production by default (`USAGE_ENFORCE`); amounts per plan in `config/plans.ts` (AI hours, stream hours, storage, AI writing dollars, seats).
- [ ] **3.4 Audio enhance limits.** Built: no plan limit or usage count found in `backend/src/services/audioEnhance/` (confirm). Decide whether it counts against a plan's AI hours, and whether Free gets it.

**Publishing**
- [ ] **3.5 YouTube default visibility.** Built: the composer starts every post as Private; Unlisted and Public are greyed out until `YOUTUBE_AUDITED` (`ComposerFields.tsx`). The Publisher's YouTube drafts ask for Public (branch `publisher-autopilot`). Made-for-kids must be answered every time.
- [ ] **3.6 TikTok default.** Built: before the audit, inbox drafts or "only me"; the Publisher always sends TikTok to the inbox, even after the audit (branch). Keep?
- [ ] **3.7 Publisher worker defaults** (backend/CLAUDE.md "Publisher worker"): on by default in drafts-for-approval mode (ux-ai-trust, 2026-12-06: approve first; nothing posts without a person unless autopilot is turned on with its warning); clips scoring 60 or more; at most 3 per take per account; no posts between 22:00 and 08:00 (posting-time zone); at most 1 a day and 5 a week per account; the same clip never twice to one account.
- [ ] **3.8 Publisher autopilot.** Built: opt-in per account, auto-approves drafts scoring 80 or more, re-checked at send time, Pause all; YouTube and TikTok only. Since 2026-12-06 turning it on shows "Autopilot posts to this account without asking you first." and must be confirmed; an autopilot stored before that counts as drafts until someone confirms again (same for Engager autopilot).
- [ ] **3.9 Engager defaults** (backend/CLAUDE.md "Engager"): comments kept 30 days (`ENGAGE_KEEP_DAYS`, YouTube's 30-day rule); checked every 15 minutes while a Cue post is under a week old (`ENGAGE_POLL_MIN`); autopilot off by default, praise only, a fixed thank-you with no name (never AI text), 20 a day by default (max 50); spam hidden in Cue only, abuse flagged to owners and admins. **Autopilot replies carry no "sent automatically" marker**: keep or add one (lawyer question 4.13).
- [ ] **3.10 YouTube daily quota split** (all share one 10,000-unit day until 1.3 raises it):
  - Stream alerts from YouTube live chat: up to 3,000 units a day across all hosts, one read every 30 s at most (`ALERT_YOUTUBE_DAILY_UNITS`, `ALERT_YOUTUBE_POLL_MS`).
  - Combined stream chat: stops when fewer than 2 uploads' worth would remain (`services/streamChat/connections.ts`).
  - Engager comments: at most 20% of the day and never below 2 uploads' worth left (`ENGAGE_YT_SHARE`, `ENGAGE_RESERVE_UPLOADS`; branch).
  - Post results: waits for the next day when fewer than 3,400 units would remain (`YOUTUBE_METRICS_RESERVE`; branch).
  - Go live by sign-in: about 4 units per broadcast.
  - Followed channels (competitors): at most 5% of the day and never below 2 uploads' worth left (`COMPETITOR_YT_SHARE`, `ENGAGE_RESERVE_UPLOADS`; about 15 units a day per workspace with 10 channels, 1 unit per channel added). `YOUTUBE_PUBLIC_API_KEY` (optional) reads them for workspaces without a connected channel; its units are counted in the same day even if the key is on another Google project (branch).
  - Audience details use the YouTube Analytics API (its own quota, 3 reports per channel a day), not Data API units.
  - Decide the order of priority (recommended: uploads first) and confirm these numbers, or wait for the quota increase.
- [ ] **3.11 Combined stream chat on.** Built: off (`STREAM_CHAT_CONNECT=0`); 1 reads YouTube and Twitch chat while live. Turn on at launch?

**Meetings**
- [ ] **3.12 Workspace meeting rules defaults.** Built: everything on (transcription, guests from outside the workspace transcribed, assistant for anyone, AI writing, memory, Linear, Slack, autopilot, share by link) and meetings kept until deleted (`backend/src/utils/meetingPolicy.ts`). Options include a default retention such as 365 days, or business plans starting with some of it off. Ask the lawyer first (4.12).
- [ ] **3.13 Meeting memory opt-in.** Built: on by default for the host; everyone else who can read the meeting opts in with "Remember this meeting".
- [ ] **3.14 Meeting follow-ups.** Built: due-date reminder emails off per item until switched on; agent-action autopilot off per tool; the follow-up email is never sent automatically.

**Other**
- [ ] **3.15 Podcast owner email in the feed.** Built: always shown when nothing is chosen (`models/Podcast.ts emailInFeed`); options are temporary (1-30 days, for directory verification codes) or hidden. Change the default to temporary?
- [ ] **3.16 Product analytics consent.** Built: on, with an opt-out in Settings > Privacy & data; browser "Global Privacy Control" honoured. Switch to opt-in for EU/UK if the lawyer says so (4.8).
- [ ] **3.17 Support reply promise.** Built: 24 hours (`SUPPORT_REPLY_HOURS`), shown to people and used for the inbox's late markers. Also: built-in status page or an outside one; outside help desk or not.
  - **Owner to set staffing (prod-human-support, 2026-12-09).** Every conversation now shows the person an expected first-reply time ("Expect a reply by 3:40 PM tomorrow") computed from `SUPPORT_REPLY_HOURS` (default **24**, a placeholder, not a decision), and the staff inbox marks a conversation overdue past it and reports the share answered within it. Pick the number the team can actually staff (who answers, which hours and days, weekends, time zones, holiday cover), set `SUPPORT_REPLY_HOURS` to it, and list the people in `SUPPORT_STAFF_IDS` (2.9). The promise is plain hours around the clock (no business-hours calendar yet): if nobody answers at weekends, set a number that still holds on a Friday evening. "Talk to a person" is on every help surface with no bot in front; keep it that way (research: StreamYard's AI-bot support is a top complaint, Restream's human support its most praised trait).
- [ ] **3.21 Ticket fee, account setup and refunds.** Built: Cue keeps **5%** of each ticket (PRODUCT_VISION; Crowdcast Lite/Pro and Luma Free also take 5%), Stripe's card fee is paid by the creator on top. Connected accounts: Accounts v2, full Stripe Dashboard, Stripe collects its fees from the creator and carries negative balances (direct charges; Stripe's recommendation for SaaS platforms whose users run their own business). The alternative, an Express-style dashboard with Stripe still carrying losses, is a Stripe public preview (lighter onboarding for small creators); revisit when it is GA. Refunds: the creator picks the rule shown to buyers (default "Buyers ask me, I decide"); a host refund returns Cue's fee; "Refund everyone" for a cancelled event is a button, not automatic. Per Cue account, not per workspace. Keep all of this?
- [ ] **3.18 EU data residency at launch or later.** Affects Mongo, R2 and LiveKit regions, so decide with 2.1. Lawyer question 4.9.
- [ ] **3.19 Webinar audience capacity.** Built: 1,000 per webinar by default, with a "you are next" waiting slate past that. Keep?
- [ ] **3.22 Copyrighted music: reminder only, or real fingerprinting?** Built (rec-music-filter, backend/CLAUDE.md "Keep music out of recordings and clips"): music played through Cue is its own track, the setup switch "Keep music out of recordings and clips" (default on for Twitch/YouTube) keeps it out of the saved finished show, replays and clips, mixed computer/screen sound gets a warning and a mute-a-stretch action, and the composer shows a copyright reminder. None of this recognises a song. Real audio fingerprinting (what YouTube Content ID and Twitch's VOD muting do) needs an outside service (for example ACRCloud, Audible Magic or AudD: per-minute pricing, a contract, and sending audio to them, which the privacy notes must then name). Decide: keep the reminder, or buy a fingerprinting service and check clips before publishing.
- [ ] **3.23 Owner decides reward (referrals).** Built: each account has a referral link and Settings > Referrals counts invited, signed up and started a paid plan; attribution is first touch with a 30-day cookie; same account, mailbox or company domain, same payment card or bank account and refunds are refused; a payment whose fingerprint cannot be read (Stripe error, Link) does not convert until a later invoice can be checked. **No reward is granted until you set one** in `backend/src/config/referrals.ts` (`REFERRAL_REWARD`, default `none`): `credit` (Stripe customer balance on the referrer, in cents, applied to their next invoice) or `minutes` (extra AI minutes on their growth profile; counting them against plan limits is not wired yet). A reward is granted only after the referred plan stands `HOLD_DAYS` (30) without a refund, at most 50 per referrer. Also: add `charge.refunded` to the platform Stripe webhook's events (2.6) so refunds reach referrals. Decide the reward (Dropbox gives space, Riverside credit) and whether the referred person gets something too (not built).
- [ ] **3.24 "Made with Cue" badge.** Built: on every Free plan's public registration, watch and replay pages, the embeddable player, a 2-second end card on video exports, and a line in podcast episode notes; paid plans can turn it off in Settings > Referrals. Keep these surfaces? The embeddable player can be framed by any site unless the host lists sites (CSP frame-ancestors); keep "any site" as the default for public streams?
- [ ] **3.20 Launch mechanics.** Recommended: final production build Wed 2027-01-27; the 31st (a Sunday) is a switch (sign-up open, announcement), not a deploy. Beta list of 20-50 creators by Mon 2026-12-14, invites Fri 2027-01-08 (B10).

**Team trust (adv-audit-logs, adv-sso)**
- [ ] **3.29 Audit log history per plan.** Built (draft numbers in `backend/src/utils/auditRules.ts AUDIT_DAYS`): Free 7 days, Creator 30, Pro 90, Business 365. Every line is stored a year on every plan (the activity log's TTL), so upgrading shows older lines at once. Owner to set; Slack and Notion keep audit logs for their top plans only.
- [ ] **3.30 Who gets single sign-on.** Built: every team workspace, no plan gate. Decide whether SSO is a Business-only feature (most tools sell it on the top plan) and whether "Require SSO" is too. The default role for people SSO adds is the owner's choice per workspace (Viewer by default).
- [ ] **3.31 Export for LMS: Business only? (OWNER DECISION, adv-scorm-lms).** Built (backend/CLAUDE.md "Export for LMS"): SCORM 1.2 / 2004 packages of an edit's export or a webinar replay are on the **Business** plan only (`backend/src/utils/lmsRules.ts LMS_PLANS`), refused only when `USAGE_ENFORCE` is on. Also decide: zips kept 7 days; streamed links last 30, 90 or 365 days (default 365) and are refused for private videos; embedded packages capped at `LMS_PACKAGE_MAX_MB` (2048), with a warning above 100 MB; quiz pass mark 70%. Before launch, import one package of each version into a real LMS (SCORM Cloud free tier, Moodle) and check completion and score arrive (never done: only the in-house runtime stub).

---

- [ ] **3.32 Bitrate ladder for the watch page (OWNER DECISION, not built).** The webinar watch page and embed play Cue's own LL-HLS from MediaMTX as one rendition (the program at 720p/1080p). An adaptive ladder (1080/720/480/360) would help viewers on weak connections, but MediaMTX does not transcode: it needs an ffmpeg transcode per live webinar (about 2-3 CPU cores for a 1080p ladder), a multivariant playlist Cue serves over MediaMTX's per-path playlists, and keyframe-aligned renditions. Platforms (YouTube, Twitch, Facebook) build their own ladders from the single stream Cue sends, so no destination needs one. Decide whether watch-page viewers on slow connections justify that cost before it is built.
- [ ] **3.25 Tips and memberships: fee and tax (OWNER DECISION).** Built (mon-tips, mon-memberships; backend/CLAUDE.md "Tips and memberships"): Cue keeps **5%** of each tip (`TIP_FEE_PERCENT`) and **5%** of each membership payment (`MEMBER_FEE_PERCENT`, as Stripe `application_fee_percent`), placeholders until you set them (Ko-fi takes 0-5%, Patreon 8-12%, YouTube memberships 30%). Stripe's card fee comes out of the creator's payout. Tax: the creator is the seller of record on their own Stripe account (direct charges), so Cue turns on no automatic tax; tier prices are shown "plus any tax". Decide: the two fees, and whether to offer Stripe Tax on creators' accounts (needs their own tax registrations). Also decide whether a refunded tip should return Cue's fee (built: yes) and whether creators may refund membership payments from Cue (not built; Stripe Dashboard only).
- [ ] **3.26 Products and pay-per-view: fee, file size, downloads, storage (OWNER DECISION).** Built (mon-digital-products-ppv; backend/CLAUDE.md "Products, pay-per-view, revenue and sponsors"): Cue keeps **5%** of each sale (`PRODUCT_FEE_PERCENT`, application fee on a direct charge; returned on refunds made in Cue), files up to **500 MB** (`PRODUCT_FILE_MAX_MB`, max 4096), **5 downloads** per buyer by default (`PRODUCT_DOWNLOAD_CAP`, the creator can set 1-50 per product). Gumroad takes 10%, Lemon Squeezy 5% + 50c, Vimeo OTT 10%. Decide the fee, the size limit, whether product files count against the plan's storage (not counted yet), and whether a creator deleting their account should refund buyers (built: buyers lose access, no refund). Tax as in 3.25 (creator is the seller; no automatic tax). Sponsorship tracking (mon-sponsorship) takes no fee: Cue moves no sponsor money.
- [ ] **3.27 Sponsored post wording (OWNER + LAWYER).** Posts from a show a sponsor deal covers, or from an edit with a sponsor-read marker, get "#ad Paid partnership with <brand>: <link>" at the start of the caption/description (reworded allowed, removal not). The platforms' own paid-partnership switches are now sent too (backend/CLAUDE.md "Products, pay-per-view, revenue and sponsors"; `services/social/paidPartnership.ts`): YouTube `paidProductPlacementDetails.hasPaidProductPlacement` ("Includes paid promotion"), TikTok `brand_content_toggle` on direct public posts (`brand_organic_toggle` always false; inbox drafts and "Only me" posts get a note to turn it on in TikTok), Instagram `is_paid_partnership` (label with no brand named). Facebook Page branded content needs the brand's own Page id (`sponsor_id`) and LinkedIn/X have no switch: the caption line is their disclosure. Checked only against Cue's fake platforms. Confirm the wording meets the FTC Endorsement Guides and the platforms' policies, and **verify on real accounts** (one sponsored post each): YouTube shows "Includes paid promotion" on the watch page and accepts the part on an unaudited project; TikTok Direct Post accepts both toggles and shows "Paid partnership" (and whether it refuses branded content with SELF_ONLY, as its sharing guidelines say); Instagram shows "Paid partnership" on the Reel and whether `is_paid_partnership` needs an extra permission or App Review (`instagram_branded_content_creator`?). Decide whether deals should store the brand's Instagram user id (`branded_content_sponsor_ids`, looked up with Business Discovery) and Facebook Page id (`sponsor_id`) so the brand is named.
- [ ] **3.28 White label and custom domains: which plan (OWNER DECISION).** Built (adv-white-label, adv-cdn-custom): drafted as **Business only** in `backend/src/config/whiteLabelPlans.ts` (`WHITE_LABEL_PLANS`); Vimeo, Wistia and Livestorm keep removing their branding for top tiers. White label removes "Made with Cue" and Cue's name from public pages, the embed, viewer emails (wordmark and From name; the sending address stays Cue's), podcast notes and the export end card. A workspace leaving the plan loses both at once (pages go back to Cue's look; its domain stops answering within a minute). Decide the plan, and whether the price page should list it (it does not yet).

## 4. Questions for the lawyer

Send `docs/legal/OPEN_QUESTIONS.md` and the draft policies (`frontend/components/tape/legal-privacy.tsx`, `legal-privacy-detail.tsx`, `legal-content.tsx`). Answers wanted by Fri 2027-01-08, signed-off texts by Fri 2027-01-15 (A2). Numbers match OPEN_QUESTIONS.

- [ ] **4.0 Owner decisions already made** (top of OPEN_QUESTIONS): host consents by pressing Record; consent records kept with the host's account; name-only guests deleted after 90 days unused; Gmail and LiveKit named as processors. Confirm or push back.
- [ ] **4.1 Face positions.** Is auto-framing's face position detection "biometric" under BIPA, Texas, Washington or GDPR Art. 9?
- [ ] **4.2 Meeting transcription consent.** Is notice plus opt-out enough in all-party consent states, Germany and Canada, or is an explicit "I agree" needed?
- [ ] **4.3 Guests in a host's recording.** Host as controller, Cue as processor? Can Cue answer a guest's erasure request with "ask the host"? Guest photos in quote cards?
- [ ] **4.4 Webinar certificates kept after registrants are purged.** Lawful basis, self-deletion, public verification page. Also fix M7 and M9: the registration consent text does not mention watch time, certificates or the viewer count (DATA_RETENTION "Mismatches").
- [ ] **4.5 Reviewer names.** Host as controller; is a notice needed on the review page; one-year activity log.
- [ ] **4.6 Minors.** COPPA (guests need no account), EU age of consent, UK Children's Code; age statement or parent consent?
- [ ] **4.7 DPA template for business customers.** Supply or approve one; processor record of processing.
- [ ] **4.8 Product analytics and activation dates.** Legitimate interest with opt-out, or opt-in for EU/UK? No cookie banner since nothing is stored on the device? PostHog EU as sub-processor? Deleted accounts' events are removed from PostHog by hand today (DATA_RETENTION Gap 3).
- [ ] **4.9 Data residency and translation.** EU residency needed, or SCCs plus the Data Privacy Framework? The unofficial Google translation endpoint must go (2.4).
- [ ] **4.10 Recording consent wording in the green room.** Specific enough for GDPR and two-party consent? Link Cue's policy too? Is pressing Join enough, or a checkbox? Also M8: the studio join page does not mention recording.
- [ ] **4.11 Smaller points.** Support chats kept 180 days; staff notes left out of the export; podcast listener hashing; user agents and guest emails on participant rows; export completeness; Google "Limited Use" statement and Dropbox line before Drive/Dropbox import is switched on.
- [ ] **4.12 Workspace meeting rules.** Who answers for consent; should Cue require "I agree" everywhere; can Cue say "not used to train AI" (needs 2.2's data-use settings); default retention; memory after turning it off; admins reading every meeting.
- [ ] **4.13 Commenters' data in the Engager** (OPEN_QUESTIONS). Creator's legitimate interest as basis; 30 days; following deletions on YouTube; "sensitive" labels and Art. 9; Anthropic as sub-processor for drafts; YouTube's stored-data rule; autopilot replies without a "sent automatically" marker (3.9).
- [ ] **4.14 Sub-processor list.** Add each vendor before switching it on: Anthropic, PostHog, the chosen speech/translation/voice vendors (2.3-2.5), the email provider (2.7), Stripe, Sentry, LiveKit Cloud and the host (2.1), Auphonic if used (2.18). Tracked: docs/AI_PROVIDERS.md "Privacy note"; DATA_RETENTION.
- [ ] **4.16 Selling tickets: marketplace facilitator tax, EU deemed supplier, refunds law, creator seller terms.** OPEN_QUESTIONS 15. Needed before 2.20 goes live.
- [ ] **4.15 Retention gaps.** No automatic deletion of inactive full accounts; log and mailbox retention depend on hosting and email settings (DATA_RETENTION "Gaps" 1-2). Acceptable at launch?
- [ ] **4.24 "We never train AI models on your content." (Owner/legal to confirm.)** Shown in Settings > Privacy & data, Settings > AI services and on the pricing page (`frontend/components/tape/settings/NoTrainingNote.tsx`). Every AI path and the provider setting behind it: `docs/legal/AI_NO_TRAINING.md`. Before launch: confirm the wording, confirm each provider in writing (Anthropic 2.2, the speech/translation/voice vendors 2.3-2.5; ElevenLabs only under terms that exclude training), and add the line to the terms and privacy policy.
- [ ] **4.25 Voice clone consent.** Built: one's own voice needs a ticked statement and typed name; anyone else's voice needs them, signed in to their own Cue account, to say a consent sentence on a 7-day single-use link sent only to them, and the recording is kept with the voice (no speaker check that it is their voice; guests without an account cannot be asked) (`utils/voiceConsentRules.ts`). Is a spoken sentence plus typed name enough evidence (ELVIS Act, state right-of-publicity, EU AI Act Art. 50)? Keep consent recordings how long after the voice is deleted (today: deleted with it)?
- [ ] **4.23 Guest release default template (Owner/legal to write).** Hosts can start a guest release from Cue's draft (`backend/src/services/guestBooking/releaseTemplate.ts`, marked "DRAFT: replace with your own release before guests see it"; Settings > Guest booking > Releases says it is not legal advice). Needed: the final template wording (recording, editing, clips, promotion, any territory, no payment, how a guest asks for removal; Cue is not a party), whether a typed name plus "I agree" box is a valid e-signature for it (ESIGN/UETA, eIDAS simple e-signature), what the signed record must hold (today: exact text + SHA-256, version, typed name, email, UTC time, where signed, CDN country, no IP), how long signatures are kept (today: with the host's account; 90 days after a cancelled booking), and the lawful basis for keeping a guest's headshot and bio.

---

### Trust and safety (gap-trust-safety, gap-admin-console): Owner/legal to fill

The code is built (backend CLAUDE.md "Trust and safety and the admin console"); these are placeholders marked "Owner/legal to fill" on the pages.

- [ ] **4.17 Register a DMCA designated agent** with the US Copyright Office (online form, a small fee, renew every 3 years) and put the agent's name, postal address, phone and email on `/dmca` (`frontend/components/tape/trust/DmcaForm.tsx`, `LegalPlaceholder`) and in the Terms. Without a registered agent the 512(c) safe harbor does not apply.
- [ ] **4.18 Final wording** of `/dmca`, `/dmca/counter/<id>` (the two sworn statements and the jurisdiction consent follow 17 USC 512(c)(3) and 512(g)(3) word for word today), `/report`, the Report dialog and the five trust emails (`backend/src/services/email/templates/trust.ts`).
- [ ] **4.19 Repeat-infringer policy numbers:** 3 upheld strikes in 365 days suspends (`backend/src/utils/trustRules.ts` REPEAT_INFRINGER_STRIKES, STRIKE_WINDOW_DAYS); restore 10 business days after the counter-notice is forwarded (public holidays not counted out). Confirm, and publish the policy in the Terms (512(i) requires it to be "reasonably implemented" and told to users).
- [ ] **4.20 Content rules** the Report reasons point to (harassment, illegal, spam): write the community guidelines page the warning email links to (today it links to `/terms`). Also EU DSA notice-and-action duties (statement of reasons to the owner, a single point of contact) if Cue serves the EU.
- [ ] **4.21 Who is staff:** the admin console and trust queue use the support staff list (`SUPPORT_STAFF_IDS` plus `ADMIN_USER_ID`). Set it in production; nobody listed = the console answers 404.
- [ ] **4.22 Refunds from the console** go to Stripe (`POST /v1/refunds` on the latest charge). Tested only against Stripe's test mode shape; real refunds need the live keys (2.x Stripe) and a refund policy that matches the pricing page.

## 5. Things only a person can test

The code is checked with fake devices and stubbed platforms only (LAUNCH_PLAN 1.1). Device passes are planned for weeks 4 and 6 (B11: an iPhone, an Android phone, a Mac with Safari, a Windows laptop, a USB mic, an external camera, or a device cloud).

- [ ] **5.1 Join from a real phone** (iPhone Safari and Android Chrome): guest join, camera and mic, switching apps mid-take, the recording still arrives. Settings path in the phone guide is marked OWNER-CONFIRM (`frontend/lib/help/guidesAccounts.ts`).
- [ ] **5.2 Safari and iPhone hold-to-talk.** The meeting assistant opens a second mic capture while held; Safari or iPhone may end the room mic. Check the room mic survives (STATE 2026-11-30 `merge-prep`).
- [ ] **5.3 Real network drop and a one-hour session** on real hardware; the connection-lost screen has never been seen live.
- [ ] **5.4 Real YouTube and Twitch ingest.** Pasted key and sign-in go live, to a test channel on each; the YouTube broadcast starts and ends by itself; Twitch title and category change. Also the webinar watch page over real egress and HLS.
- [ ] **5.5 Ear test of Enhance audio** on a real two-person take (different mics and rooms): Podcast and Video targets, Original/Enhanced switch, the FLAC download. Optionally against Auphonic.
- [ ] **5.6 First real post per platform** to a test account once each app exists: YouTube (private, then public after audit), TikTok (inbox draft), Instagram, Facebook, LinkedIn, X; a scheduled post; Results numbers appear (branch).
- [ ] **5.7 Real connects:** Linear issue and Slack recap from a meeting; a Jira issue (label `cue-...` present, due date where the project's screen has it), an Asana task (in a project and in My tasks), a Notion recap on a page and as a database row, a tentative Google Calendar event with attendees and no invite emails; then disconnect each and check the tool forgot Cue (Jira: Connected apps); Twitch, Streamlabs, StreamElements and Ko-fi alert sources while live (Ko-fi needs `<API>` reachable from the internet).
- [ ] **5.14 Real CRM accounts (webinar CRM sync, only stubs so far).** With 1.19 and 1.20 done and a Mailchimp key: connect each from a webinar's page, register with every question type, check the HubSpot contact (mapped fields and the four `cue_webinar_*` properties), the Salesforce Lead (Company, LeadSource, Description), the Mailchimp member (transactional without the consent box, subscribed with it; the webinar and status tags); after a real show check Attended with live minutes and No-show; watch a replay and check "Watched the replay"; revoke Cue at each vendor and check the webinar page asks to reconnect and the inbox line arrives; then disconnect and check HubSpot and Salesforce forgot Cue. Vendor facts marked OWNER-CONFIRM in `backend/src/services/crm/*Api.ts`.
- [ ] **5.8 Real submit and verification flows:** each platform review submission with its demo video (1.2-1.8); Apple Podcasts and Spotify feed submission (2.17); Stripe checkout, portal and a failed payment in test mode (2.6); each email kind to mail-tester.com, Gmail and Outlook with SPF, DKIM and DMARC passing (docs/EMAILS.md step 8).
- [ ] **5.10 Real stream listings and presets (stream-titles-schedule, stream-platform-presets).** With a test YouTube channel and a Twitch Affiliate channel connected for going live: Bookings > a booking's menu > Stream listings, save a title, description, unlisted privacy and a JPEG thumbnail; check the upcoming stream appears in YouTube Studio (Upcoming) and on the Twitch schedule; move the booking by an hour and see both move; go live and check YouTube uses that same upcoming page (not a second broadcast); cancel another listed booking and see both removed. Twitch asks for `channel:manage:schedule`: reconnect an older Twitch account once. Check the YouTube quota costs used (`youtubeSchedule.ts SCHEDULE_UNITS`, `youtubeLive.ts LIVE_UNITS`: 50 per insert/update/delete/bind/thumbnail, 1 per list) against the Cloud console's quota page. Then stream one show with each preset (Recommended, 720p, Vertical 9:16) to each platform and check the platform's stream health page shows the resolution, bitrate and 2 s keyframes (`backend/src/utils/streamPresets.ts`, OWNER-CONFIRM lines), and a vertical stream shows as vertical on YouTube.
- [ ] **5.9 Check the platform facts marked OWNER-CONFIRM** against the real developer dashboards when each app is created: Meta permissions, limits and Graph version (`backend/src/services/social/meta*.ts`); LinkedIn and X (`linkedinApi.ts`, `xApi.ts`, `oauthLx.ts`, `config.ts`); alert sources (`backend/src/services/alerts/sources/`); podcast directories (`backend/src/services/podcast/directories.ts`, `podcastIndex.ts`); streaming platforms' menus and bitrates (`frontend/components/tape/setups/platforms.ts`); help guides (`ownerConfirm` in `frontend/lib/help/guides*.ts`).
- [ ] **5.11 Real Stripe test for tips and memberships (only the in-process fake so far).** In a Stripe sandbox with Connect on (2.20, 2.21): connect a test creator account, turn on tips, tip from a watch page with a test card while the studio is open (the Alerts card shows it), refund it from Settings > Tips and members; make a tier, join it with a test card from the creator page, check the welcome email's member page link, open a members-only replay, cancel in one click (the customer portal on the connected account too), advance the subscription with a Stripe test clock past the period end and check access ends and the ended email; check the renewal reminder 3 days before with a test clock; delete the creator account with a live member and check the subscription is cancelled. Confirm `invoice.paid` names its subscription under `parent.subscription_details` on the pinned API version.
- [ ] **5.15 Real stream delay, backup server and reconnects (stream-abr-delay-failover; only egress stubbed + local MediaMTX so far).** With the real LiveKit egress worker and 2.23 set up, on a YouTube test channel and a Twitch test channel: (a) a destination with a 30 s delay: time a clap in the studio against the YouTube/Twitch player (expect delay + the platform's own latency); Stop and check the last 30 s still reach the platform; (b) YouTube backup server, "Switch to it if the main server drops": go live, then block `a.rtmp.youtube.com` on the egress host (firewall) and check the row moves to "On the backup server" and YouTube Studio shows the backup stream; then "Send to both": YouTube Studio's stream health should show main and backup both received (confirm the `rtmp://b.rtmp.youtube.com/live2?backup=1/<key>` address is accepted by LiveKit egress's RTMP output, and by ffmpeg with a delay); (c) pull the egress host's network for ~5 s: the row reads Reconnecting, then "Reconnected to YouTube after N s"; (d) a delayed destination to rtmps YouTube and to Twitch: the pinned rtmp address with tcUrl is accepted by both platforms (rtmp) and rtmps works by name; (e) kill the API process running a relay with two API instances: the other adopts it within ~30 s (viewers see a pause about the delay's length).
- [ ] **5.12 Real identity providers for single sign-on (adv-sso; only the in-process fake so far).** For each of Okta (a free developer org), Microsoft Entra ID (a test tenant) and Google Workspace (a test domain): register a web app with redirect URI `<FRONTEND_URL>/sso/callback`, scopes openid email profile; paste issuer, client id and secret in Settings > Single sign-on; Test sign-in; add a real domain and publish the TXT record `_cue-verification.<domain>` at its DNS host; Verify; turn on; sign in a new person (joins with the default role) and an existing one (linked, password kept); turn on Require SSO and check a member's password sign-in is refused while the owner's still works. Also check: Okta with an MFA policy sends `amr` containing `mfa` (the "trust the provider's MFA" setting skips the Cue code); Entra needs the optional `email` claim added in Token configuration and the single-tenant issuer `https://login.microsoftonline.com/<tenant>/v2.0`; Google sends `hd` only for Workspace accounts (a personal Google account on the work address must be refused). Record any provider that needs `client_secret_post` or a different scope.
- [ ] **5.13 Real Stripe test for products and pay-per-view (only the fake so far).** In the same sandbox: upload a file product and sell an export as pay-per-view; buy each with a test card from the product page (signed out), check the purchase email link, download until the cap refuses, watch the video (and that it keeps playing past 20 minutes as the link renews); refund one from Settings > Products and one from the Stripe Dashboard, check both end access and the buyer gets the refund email; check Settings > Revenue matches the Stripe Dashboard (gross, Cue's application fees, refunds) and the CSV opens in Excel and Google Sheets. Confirm a membership `invoice.paid` carries `amount_paid` and a payment intent on the pinned API version (Revenue reads them; a Dashboard refund of a membership payment is matched by payment intent).
