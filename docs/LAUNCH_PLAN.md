# Cue launch plan: 2026-11-27 to 2027-01-31

Written 2026-11-27. Target launch **Sunday 2027-01-31** (owner decision 2026-11-10: no cuts, build P0 to P3 in order). This plan covers the 9 weeks from today.

Sources: `STATE.md`, `CLAUDE.md`, `docs/CI.md`, `docs/LOAD_AND_COST.md`, `docs/STUDIO_PERFORMANCE.md`, `docs/UX_IMPROVEMENT_BACKLOG.md`, `docs/security/REVIEW_2026-11-25.md`, `docs/setups/PLAN.md`; and from the `merge-prep` branch (not yet merged into `redesign-foundation` at `cf07e1857`): `docs/OPS_MONITORING.md`, `docs/AUTH_FLOWS.md`, `docs/legal/OPEN_QUESTIONS.md`. Tracker snapshot dated 2026-11-26 (315 items: 117 done, 58 partial, 11 in progress, 8 mock, 121 not started). The tracker may lag the code; check an item before relying on its status. `LAUNCH_READINESS.md` (root) is out of date: its 13 reliability issues were fixed on 2026-11-12.

How to read this:
- **Owner** = only the owner can do it (accounts, money, legal, decisions, real devices).
- **Build** = code work by the lead and worktree agents.
- Every date is a "start by" or "done by" date. A missed owner date moves the launch risk, not the build.

---

## 1. Where things stand

### 1.1 Built, and how far it is verified

"e2e" = Playwright in Chrome with fake camera and mic (51 spec files green on 2026-11-24, CI runs them in 4 shards). "Mock browsers" = Playwright WebKit/Firefox with mock devices. Nothing has been tested on a real phone, a real Safari with real devices, or against a real platform account.

| Area | Built (one line) | Verified in a browser | Still needs real devices or accounts |
|---|---|---|---|
| Live studio | LiveKit call, green room, roles (host, producer push-to-talk, guest), guest rules, moderation, reconnect and rejoin, host drop handover, shortcuts, marks | e2e; Safari and Firefox guests with mock devices | Real iPhone/Android, real Safari, a real network drop (connection-lost UI never seen live), a one-hour session on real hardware |
| Recording | Local segmented recording, crash journal, resumable R2 uploads, take assembly, late joiners, lossless WAV, audio-only takes | e2e incl. refresh mid-take; Firefox/Safari mock | Production R2 bucket; phone guest switching apps mid-take; Safari real devices |
| Backup copy (server side) | LiveKit egress per person on paid plans | Local Docker egress only (not in CI) | Production egress workers or LiveKit Cloud egress |
| Setups and streaming | Scene editor (33 source kinds), compositor, RTMP multistream, 16:9/9:16/1:1, Go live, private test stream, stream health | e2e; streams checked locally into MediaMTX with ffmpeg | Real YouTube/Twitch ingest; production egress; Streamlabs/StreamElements widgets (owner account); desktop audio |
| Platform connect (stream to YouTube/Twitch by account) | Built on branch (`stream-oauth-connect`, 2026-11-30): sign in with YouTube (creates, binds and ends the broadcast; title, description, privacy, made-for-kids) or Twitch (reads the key; title, category) from Setups and Go live; "not set up" without app keys; manual RTMP keys unchanged. Kick, Meta, LinkedIn not started | No (checks with stubbed platform APIs only) | Google project with `youtube.force-ssl` (sensitive scope verification), Twitch developer app, a test channel on each |
| Library and uploads | Shows, sessions, uploads, resumable batch, proxies, phone and link import, rename/delete, marks, chapters | e2e (library, uploads) | Production R2 lifecycle (incomplete uploads >= 8 days) |
| Editor | Text-based editing, timeline, multicam, multi-source, captions, transitions, colour, titles, sound clean-up, audio mix, export incl. overlays | e2e (about 30 editor specs) | A real long take with real cameras; Safari/Firefox; export workers sized for production |
| Transcription, translation, voice | Local Whisper (small, CPU), long-file splitting, recovery; translation via an unofficial Google endpoint; Coqui TTS | e2e where the service runs locally (not in CI) | A GPU host or a hosted speech API; a paid translation API; a commercially licensed TTS (Coqui XTTS licence is non-commercial) |
| Clips | Transcript-based detection, host marks as hints, review, nudge, crop, render, platform formats, auto-framing | e2e | LLM moment scoring (not started, needs key) |
| AI writing | Titles, descriptions, tags, hooks, quote ranking, chapter titles; LLM layer with metering and plan caps | e2e of the "not set up" state only | `ANTHROPIC_API_KEY`; never run against the real API |
| Meetings | Conversation mode with live transcript, opt-out, Library > Meetings | e2e written; needs the transcription service (excluded from CI) | Real-time speech at production latency; notes and actions need the key |
| Webinars, podcasts, workspaces, review links, quote cards, whiteboard, polls | Built 2026-11-24/25 by parallel agents | Static UX audit plus some e2e; More-menu position on a 375 px phone not checked | Podcast directory submission (Apple, Spotify) |
| Bookings, invites, email | Bookings, ICS invites, reminders, cancellations | e2e with `EMAIL_MODE=outbox` | A transactional email provider and authenticated domain (today it sends from the owner's Gmail) |
| Accounts and security | Rotating sign-in, email verify, reset, email change, Google sign-in, GitHub with state and PKCE, account deletion, rate limits in Redis, two security reviews | curl suites and e2e (auth-flows on `merge-prep`) | Production Google OAuth client; OAuth consent screen verification |
| Plans and usage | Plans, usage counting, caps (`USAGE_ENFORCE`), Settings > Plan & usage | e2e of the screens | Stripe (billing is mock) |
| Ops | Sentry (off until DSN), `/health/live` and `/health/ready`, alert table, daily backups with weekly restore drill, CI, smoke test, load kit | Backups proven on the dev bucket; smoke 10/11 locally | Sentry project; uptime monitor; staging to run the load kit; CI green on GitHub Actions not yet confirmed |
| Legal | Privacy, terms, cookies, retention schedule; every text marked DRAFT | n/a | Lawyer review (`docs/legal/OPEN_QUESTIONS.md`, 11 questions) |
| Social publishing | YouTube and TikTok posting is real code (off until app credentials); composer and scheduler real (queue slots, time zones, calendar, edit/retry); Publisher worker real (drafts for approval, opt-in autopilot per account with caps, quiet hours, Pause all, decision log) | Stubbed-platform checks and a Mongo+Redis scheduling check; no browser run, no real platform | Every platform developer app and review |

### 1.2 Not started (P0 and P1, from the tracker; updated 2026-12-01)

- P0 ops: `prod-hosting-frontend`, `prod-hosting-backend`, `prod-python-services-hosting`, `prod-livekit-hosting`, `prod-data-stores`, `prod-domain-secrets`, `prod-soft-launch`. The code side of the first six is done (2026-12-02, `docs/DEPLOY.md`): images for the API/worker (one image, `PROCESS_ROLE`), web app (Vercel config or container), transcription (CPU + GPU) and the dev-only translation/voice services; compose files for managed and self-hosted stores, LiveKit + egress, Caddy; env table generated from `env.ts` with a drift check. What is left is the owner's provider choice and accounts, then the deploy itself, plus the cross-host sign-in cookie fix (DEPLOY.md section 5).
- P1 product: none left; all built since 2026-11-27 and merged into `redesign-foundation`, checked with stubbed platforms only, off until their keys (owner list: `docs/OWNER_ACTIONS.md`): `viral-llm-scoring` (a2f8bb673), `ai-repurpose-text` (835ecb456), `ai-audio-enhance` (91fb88dd7), `social-account-model` + `social-youtube` + `social-tiktok` (9322f245f), `social-meta` (15476febc), `mtg-notes-actions` (1bc77931a), `mtg-live-assistant` (8eadebbb3), `mtg-memory` (b9b6fe90f), `mtg-agent-actions` (551d51915), `mtg-admin-privacy` (25584ce78), `show-events-alerts` (ec65a9a6e; alert sources 31f19bc94), `help-how-to-connect` (a2bd724bb).
- P1 ops: `prod-app-reviews` (owner), `prod-load-test` (first local run 2026-12-10, `docs/LOAD_TEST.md`: fixes in, staging run still to do). Built and merged: `prod-product-analytics` (1e5bb4e1e), `prod-support` (4ef27bb81).
- No longer mock: `prod-billing` (Stripe behind config, 96b170b32, merged); podcast directory distribution (462192592, merged). Built and integrated on branch `social-stack` (not merged): `social-composer` + `social-scheduler` (6b5a9e620; every publish platform an adapter: YouTube, TikTok, Instagram, Facebook, LinkedIn, X), `social-engager` (4f53ca207; YouTube, Instagram, Facebook comments), `social-publisher-autopilot` (7e947a37c), `social-analytics-dashboard` (021678cb3); Twitch alerts moved onto the shared Twitch connect (purpose `alerts`).

### 1.3 Merge state

`merge-prep` holds work not yet in `redesign-foundation`: auth flows verified (`a48d025db`), legal drafts and lawyer questions (`4903b0be4`), security follow-ups (`0ccdfb75a`: LiveKit 15-minute tokens, `/uploads` scoping, `WATCH_TOKEN_SECRET`, ffmpeg protocol allowlist), monitoring coverage (`bfeaa0ed8`). Merge it and run the full e2e suite in week 1, before staging is built from it.

---

## 2. Owner blockers, ordered by lead time

Start the longest ones first. Several reviews need a live domain with privacy and terms pages and a screencast of the working feature, so the domain and legal pages come before the review submissions.

### 2.1 Weeks to months (start in week 1)

| # | Item | What to do | Lead time | Start by | Needed by |
|---|---|---|---|---|---|
| A1 | Domain, DNS, SSL | Buy the domain, put DNS on Cloudflare, plan names: app, api, lk (LiveKit), turn, media (MediaMTX), staging.* | Hours, but everything below waits on it | Mon 2026-11-30 | Wed 2026-12-02 |
| A2 | Lawyer review | Send `docs/legal/OPEN_QUESTIONS.md` and the draft policies. Biggest items: face positions and biometric laws, meeting transcription consent, recording consent wording, DPA template, minors, data residency | 1-2 weeks of work, slower over the holidays | Tue 2026-12-01 | Answers by Fri 2027-01-08; signed-off texts by Fri 2027-01-15 |
| A3 | YouTube (Google Cloud) | Project, YouTube Data API v3, OAuth client, consent screen with privacy/terms URLs on the domain; sensitive-scope verification for `youtube.upload` and live scopes; YouTube API compliance audit (uploads from unaudited projects stay private); quota extension (10,000 units/day default) | Verification 3-5 business days; audit and quota 2-6 weeks | Create Tue 2026-12-01; submit Fri 2026-12-11 | Approved by Fri 2027-01-22 |
| A4 | TikTok | Developer app, Content Posting API, then the audit (unaudited apps post private only). Needs a demo video of the working flow | 2-6 weeks | Create Tue 2026-12-01; submit Fri 2026-12-18 | Fri 2027-01-22 |
| A5 | Meta (Instagram, Facebook) | Business Verification first (days to weeks), then App Review for `instagram_content_publish`, `pages_manage_posts`, `publish_video` (Live). Instagram needs a Business or Creator test account | 2-6 weeks plus verification | Business Verification Tue 2026-12-01; App Review submit Fri 2026-12-18 | Fri 2027-01-22 (likely later) |
| A6 | LinkedIn | Apply for Community Management API and Live Events partner access | Weeks to months, may be refused | Tue 2026-12-01 | Post-launch is acceptable |
| A7 | Google sign-in | Production OAuth client and consent screen (basic scopes, brand verification) on the real domain; `GOOGLE_CLIENT_ID` is required in production | Days | Tue 2026-12-01 | Staging, Wed 2026-12-16 |
| A8 | Transactional email | Pick a provider (Postmark, Resend or Amazon SES); verify the domain; SPF, DKIM, DMARC (start `p=none`, move to `quarantine` after launch); warm up the sender with real traffic from staging and beta. Swap the Gmail SMTP settings (`EMAIL_USER`, `EMAIL_APP_PASSWORD`) for the provider's | Days to verify, 2-4 weeks to build reputation | Wed 2026-12-02 | Staging Wed 2026-12-16; warm by soft launch |
| A9 | Stripe | Activate the account (business details, bank, identity), Stripe Tax registration, decide prices per plan in `config/plans.ts`, customer portal settings | Days to 2 weeks (activation review) | Wed 2026-12-02 | Test mode by Mon 2026-12-14; live by Fri 2027-01-08 |

### 2.2 Days (start in week 1 or 2)

| # | Item | Decision or account | Start by | Needed by |
|---|---|---|---|---|
| B1 | Hosting choice (one decision, then accounts) | See 2.4 for the parts and a default recommendation | Decide Wed 2026-12-02 | Accounts by Mon 2026-12-07 |
| B2 | AI providers | Speech-to-text: GPU host for Whisper (Modal, RunPod) or a hosted API (Deepgram, AssemblyAI); Whisper small on CPU is too weak for launch (`STATE.md` 2026-11-22). Translation: DeepL or Google Cloud Translation with a DPA (the unofficial endpoint must go; legal question 9). Voice: ElevenLabs or another licensed model (Coqui XTTS is non-commercial) | Fri 2026-12-04 | Keys on staging Wed 2026-12-16 |
| B3 | `ANTHROPIC_API_KEY` | Create the key, set a monthly spend limit in the Anthropic console, put it on staging. Minutes of work; it unblocks every LLM feature | Tue 2026-12-01 | Mon 2026-12-07 (build needs it from week 2) |
| B4 | R2 production and staging buckets | Separate buckets and keys for production, staging and the load test; lifecycle: abort incomplete multipart uploads after 8 days or more, expire `backups/mongo/` after 35 days; bucket lock on `uploads/`, `recordings/`, `exports/` (about 7 days); separate keys for the backup writer; optional off-account copy | Mon 2026-12-07 | Staging Wed 2026-12-16 |
| B5 | Sentry | Organisation, backend and frontend projects, DSNs, alert rules for new issues and spikes | Mon 2026-12-07 | Staging Wed 2026-12-16 |
| B6 | Uptime monitor | A service that checks `/health/live` and `/health/ready` per instance with the alert table in `docs/OPS_MONITORING.md`; a status page (tracker `prod-support`) | Mon 2026-12-14 | Soft launch |
| B7 | Twitch and Kick apps | Developer apps (minutes) | Mon 2026-12-07 | Build in week 3 |
| B8 | X | Decide whether to pay for the API tier that allows media upload (about $200/month or more) | Mon 2026-12-14 | Post-launch is acceptable |
| B9 | Support tool | Built in: staff inbox at /support/inbox (`prod-support`). Decide: list staff in `SUPPORT_STAFF_IDS`; set up inbound mail for replies by email (Postmark inbound, `SUPPORT_INBOUND_*`); optionally copy to an outside help desk by webhook | Mon 2026-12-14 | Soft launch |
| B10 | Beta users | List of 20-50 creators for the soft launch, a feedback channel, and consent to contact them | Mon 2026-12-14 | Invites out Fri 2027-01-08 |
| B11 | Real-device QA kit | At least: an iPhone (current iOS, Safari), an Android phone (Chrome), a Mac with Safari, a Windows laptop with Chrome and Edge, one USB mic and one external camera; or a device cloud (BrowserStack) for coverage | Mon 2026-12-14 | Device pass in week 4 and week 6 |
| B12 | Podcast directories | Apple Podcasts Connect and Spotify for Creators accounts for feed submission tests | Mon 2026-12-14 | Post-launch is acceptable |

### 2.3 Decisions only (no lead time, but they block build work)

- Launch day: 2027-01-31 is a Sunday. Recommendation: the production build is final by Wed 2027-01-27, launch is a switch (sign-up open, announcement) on the 31st, not a deploy.
- Whether paid plans are on at launch (recommended yes, see section 4) and the prices.
- EU data residency at launch or later (legal question 9; affects Mongo, R2 and LiveKit regions, so decide with B1).
- Product analytics: built 2026-11-30 (`prod-product-analytics`, docs/ANALYTICS.md) server side only, so it stays consistent with the no-banner cookie position (nothing stored in the browser). Owner: choose PostHog EU cloud or self-hosted, set `ANALYTICS_KEY`, confirm opt-out (default) vs opt-in with the lawyer (OPEN_QUESTIONS 8).

### 2.4 Hosting parts and a default recommendation

The owner picks; this is the default that needs the least operations work for a one-person team.

| Part | Needs | Default recommendation |
|---|---|---|
| Frontend (Next.js 15) | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_SENTRY_DSN`; `metadataBase` set to the production origin; reachable by export workers at `EXPORT_LAYER_URL` | Vercel, or a container next to the backend |
| Backend API + Socket.io | Sticky sessions or the Redis adapter for sockets, `TRUST_PROXY` set to the real hop count, HTTPS | Containers (Fly.io, Render, Railway) or VMs behind a load balancer, 2 instances |
| Workers (BullMQ) | ffmpeg 5+ with libass, ffprobe, Chromium Headless Shell (exports), poppler-utils (PDF slides), Python with opencv (auto-frame), mongodump/mongorestore (one host with `BACKUP_ENABLED`), large temp disk | Separate worker containers or VMs, CPU-heavy; scale on queue depth |
| Python services | Transcription (also meeting live transcription every 6 s), translation, TTS | Replace with hosted APIs where possible (B2); otherwise a GPU host for Whisper |
| LiveKit + TURN + egress | Media servers, TURN over TLS 443 for strict networks, egress for streams, program recording and backup copies with Cue's custom template (`EGRESS_TEMPLATE_URL`) | LiveKit Cloud (TURN, egress and Krisp included); self-host later if cost requires. Each composite stream uses 2-6 CPUs; 16:9 + 9:16 doubles it |
| MediaMTX | Private test stream (RTMP in, HLS out over HTTPS), `TEST_STREAM_RTMP_URL`, `TEST_STREAM_PLAYER_URL` | One small VM, or next to self-hosted egress |
| Mongo | Daily backups plus provider snapshots | MongoDB Atlas, same region as the API |
| Redis | Queues and rate limits: `maxmemory-policy noeviction`, persistent connections (BullMQ) | A managed Redis with noeviction (Redis Cloud or the host's managed Redis); avoid per-request serverless Redis for BullMQ |
| Media | R2 | Already Cloudflare R2 (B4) |

### 2.5 Production secrets and settings

Generate each secret separately; never reuse `JWT_SECRET` for anything else. Store them in the host's secret manager, not in files.

Backend, required in production (start fails without them):
- `MONGODB_URI`, `JWT_SECRET`, `JWT_REFRESH_SECRET` (still required by `env.ts` although unused since rotating refresh tokens; set a random value)
- `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`
- `STREAM_KEY_SECRET` (seals stream keys and review-link copies)
- `GOOGLE_CLIENT_ID`
- `TRANSCRIPTION_WEBHOOK_SECRET`

Backend, set them or a feature is off or weakened:
- `WATCH_TOKEN_SECRET` (webinar watch and unsubscribe links), `PODCAST_STATS_SALT`, `PUBLIC_API_URL` (start-up error in production if unset), `FRONTEND_URL` (exact origin; CORS and socket origin check), `TRUST_PROXY`
- `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_WS_URL`, `EGRESS_TEMPLATE_URL`
- `REDIS_HOST`, `REDIS_PORT` (plus password/TLS settings for the managed Redis)
- `SENTRY_DSN`
- `ANTHROPIC_API_KEY`
- Email: provider credentials (replacing `EMAIL_USER`, `EMAIL_APP_PASSWORD`), `EMAIL_FROM`, `SUPPORT_EMAIL`, `CONTACT_INBOX`; remove `EMAIL_MODE=outbox`
- `SUPPORT_STAFF_IDS` (staff inbox), `SUPPORT_REPLY_HOURS` (default 24), `SUPPORT_INBOUND_ADDRESS` + `SUPPORT_INBOUND_SECRET` (replies by email), optional `SUPPORT_HELPDESK_WEBHOOK_URL` + `SUPPORT_HELPDESK_SECRET`, `SUPPORT_REPLY_KEY`, `SUPPORT_API_URL`; frontend optional `NEXT_PUBLIC_STATUS_PAGE_URL` (outside status page)
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (if GitHub sign-in is offered)
- `TRANSCRIPTION_API_URL`, `TRANSLATION_SERVICE_URL`, `TRANSLATION_HEALTH_URL`, `TTS_SERVICE_URL` (or the hosted API keys after B2)
- `TEST_STREAM_RTMP_URL`, `TEST_STREAM_PLAYER_URL`
- `EXPORT_LAYER_URL`, `EXPORT_BROWSER_PATH`, `SUBJECT_PYTHON`
- `BACKUP_ENABLED=true` on exactly one worker, `BACKUP_KEEP_DAYS`, `REC_BACKUP_ENABLED`
- `USAGE_ENFORCE=true`, `ADMIN_USER_ID` (opens Bull Board for one account)
- `CDN_URL` if a CDN fronts media or the podcast feed
- Must be unset: `URL_IMPORT_ALLOW_PRIVATE`, `DEBUG`

Coming with new work: Stripe secret key and webhook signing secret; platform client ids and secrets (Google/YouTube, TikTok, Meta, Twitch, Kick, LinkedIn, X); a token-sealing key for stored platform tokens (can reuse the `secretBox` approach with its own secret); hosted speech, translation and voice API keys.

Frontend: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_SENTRY_DSN`.

Load test only: add the real production domains to `PRODUCTION_HOSTS` in `scripts/load/lib/guard.mjs` as soon as they exist.

---

## 3. Week-by-week schedule

Owner tasks and build tasks run side by side. Build work follows the owner rule "features before ops", except where an ops step blocks a launch date (staging, production). Agents build in worktrees; the lead merges and runs e2e.

### Week 1: Fri 2026-11-27 to Sun 2026-12-06. Start every long-lead item

Owner:
- A1 domain and DNS (Mon 11-30).
- A2 lawyer engaged, questions sent (Tue 12-01).
- A3-A7 developer apps created: Google Cloud/YouTube, TikTok, Meta Business Verification, LinkedIn application, Google sign-in client (Tue 12-01).
- B3 Anthropic key with spend limit (Tue 12-01).
- A8 email provider picked, domain records added (Wed 12-02).
- A9 Stripe activation started (Wed 12-02).
- B1 hosting decision (Wed 12-02). B2 AI provider decision (Fri 12-04).

Build:
- Merge `merge-prep` into `redesign-foundation`; full e2e suite; confirm the first green CI run on GitHub Actions.
- Publish privacy, terms and cookie pages on the real domain (still marked DRAFT) so OAuth consent screens and reviews can link to them.
- `social-account-model`: connected accounts, token storage sealed like stream keys, refresh, disconnect.
- With the key: run every "not set up" AI feature against the real API once (metadata, hooks, ranking, chapter titles); fix what breaks.

### Week 2: Mon 2026-12-07 to Sun 2026-12-13. Platform integrations for the reviews

Owner:
- Hosting accounts created (B1); R2 buckets and rules (B4); Sentry (B5); Twitch and Kick apps (B7).
- Submit Google sensitive-scope verification for YouTube (A3) by Fri 12-11.
- Stripe test mode ready.

Build:
- `social-youtube` (upload video and Shorts, title, description, tags, thumbnail, schedule) working with test users.
- `social-tiktok` (Content Posting API, direct post and draft) in sandbox.
- `stream-oauth-connect` for YouTube and Twitch (go live by account, title and category).
- `viral-llm-scoring` (LLM moment scoring over the transcript, merged with the current heuristics and host marks).
- Infrastructure as code or scripted setup for staging (env files, worker image with ffmpeg, Chromium shell, poppler, opencv, mongodump).

### Week 3: Mon 2026-12-14 to Sun 2026-12-20. Staging live by Wed 12-16

Owner:
- Record demo videos for TikTok and Meta reviews from staging; submit TikTok audit and Meta App Review by Fri 12-18.
- B6 uptime monitor, B9 support tool, B10 beta list started, B11 devices ordered or device cloud account.

Build:
- **Staging up Wed 2026-12-16**: frontend, API x2, workers, hosted or GPU transcription, LiveKit (Cloud or self-host) with TURN and egress, MediaMTX, managed Mongo and Redis, staging R2, Sentry, provider email.
- `npm run smoke` against staging; full e2e suite pointed at staging where possible.
- Stripe billing on staging in test mode: Checkout, webhook that sets `User.plan`, customer portal, failed-payment handling, entitlements already in `config/plans.ts`.
- `social-meta` (Instagram Reels and Facebook) for the review demo.
- `ai-repurpose-text` (show notes, blog, newsletter, threads).

### Week 4: Mon 2026-12-21 to Sun 2026-12-27. Load test and first device pass (holiday week)

Owner:
- First real-device pass on staging (iPhone Safari, Android Chrome, Mac Safari, Windows Chrome/Edge): guest join, green room, call, a 10-minute take, refresh mid-take, switching apps on a phone mid-take, Go live to a real YouTube and Twitch test channel.
- Expect slow replies from reviewers and the lawyer.

Build:
- **Load test on staging, Mon 12-21 to Wed 12-23**, in the order in `docs/LOAD_AND_COST.md`: `public`, `api-read` at 50/100/200 rps, `studio-join` at 10/25/50 rooms, `uploads`, `jobs`; `lk load-test` for media per LiveKit node. Fill the cost model with real prices. Fix what fails; rerun.
- Fixes from the device pass.
- Social composer and scheduler on real APIs (replace mock UI); publisher approval queue.

### Week 5: Mon 2026-12-28 to Sun 2027-01-03. Production environment (holiday week)

Owner:
- Production accounts and secrets (section 2.5) created and stored; Stripe live mode keys once activated.
- Answer review questions from Google, TikTok, Meta as they arrive (they often ask for a new video or a scope change).

Build:
- **Production environment stood up by Sun 2027-01-03**, same shape as staging, sign-up closed (invite only).
- Backups on, first restore drill passes on production; alert rules live.
- Meeting notes and actions (`mtg-notes-actions`) with the key.
- Remaining P1 items by tracker order.

### Week 6: Mon 2027-01-04 to Sun 2027-01-10. Ready for beta

Owner:
- Lawyer answers in by Fri 01-08; apply the changes to the texts.
- Stripe live by Fri 01-08.
- Beta invites sent Fri 01-08 with a short guide and the feedback channel.
- Second real-device pass on production.

Build:
- Apply legal changes in product (consent wording, meeting consent, age statement, DPA link) as decided.
- Second load run on staging after the fixes; one-hour real-device studio session (`docs/STUDIO_PERFORMANCE.md` open items 9 to 14 if it shows trouble).
- Onboarding first-clip step (`prod-onboarding`), `help-how-to-connect`.

### Week 7: Mon 2027-01-11 to Sun 2027-01-17. Soft launch Tue 01-12

Owner:
- **Soft launch Tue 2027-01-12** (`prod-soft-launch`): beta creators on production, real recordings, real streams, real publishing where approved.
- Daily read of Sentry, health alerts and feedback; pick what blocks.
- Signed-off legal texts by Fri 01-15; remove DRAFT.

Build:
- Fix beta findings first, every day.
- **Feature freeze Fri 2027-01-15**: anything not merged by then ships after launch behind its own switch or waits for the next release. (This is a freeze on merging, not a cut: the tracker order stays.)

### Week 8: Mon 2027-01-18 to Sun 2027-01-24. Hardening, code freeze Fri 01-22

Owner:
- Check the state of every platform review; decide per platform: on at launch, or "publish privately / download" until approved (section 4).
- Launch announcement, landing page copy, pricing page, support docs.

Build:
- Beta fixes only. Full e2e, smoke and a short load rerun on staging with the release candidate.
- **Code freeze Fri 2027-01-22**: release candidate tagged; only launch-blocking fixes after this, each with a rerun of smoke and the affected specs.

### Week 9: Mon 2027-01-25 to Sun 2027-01-31. Launch

- Mon-Tue: last fixes on the release candidate; restore drill; check every alert fires (test alert).
- **Wed 2027-01-27: final production deploy.**
- Thu-Sat: watch; no deploys unless something is broken.
- **Sun 2027-01-31: launch** (open sign-up, switch on the approved platforms, announcement).

---

## 4. Features that need keys or accounts: launch or later

Owner rule: no cuts. These items are blocked on keys or third-party approval, not on build effort. The recommendation is to build all of them before the feature freeze where the dependency allows, and let the approval decide whether each is switched on at launch. Every one already has, or gets, a calm "not set up" or "waiting for approval" state.

| Feature | Depends on | Lead time | Recommendation |
|---|---|---|---|
| LLM moment scoring (`viral-llm-scoring`) | `ANTHROPIC_API_KEY` | Minutes | **Must-have at launch.** It is the core of the product promise ("AI surfaces viral moments"); the key is trivial to get |
| AI writing, hooks, ranking, chapter titles (built, off) | Key | Minutes | **Must-have.** Switch on in week 1 and test for real |
| Show notes, blog, newsletter, threads (`ai-repurpose-text`) | Key | Minutes | **Must-have.** Small build on the existing LLM layer |
| Meeting notes and action items (`mtg-notes-actions`) | Key | Minutes | Launch if done by the freeze; otherwise first post-launch release |
| Meeting assistant, memory, agent actions (`mtg-live-assistant`, `mtg-memory`, `mtg-agent-actions`) | Key; OAuth apps per tool (Google, Slack, Linear, Jira, Notion) for actions | Weeks for each tool's app review | Post-launch, in tracker order |
| Publish to YouTube (`social-youtube`) | Google verification + API audit | 2-6 weeks | **Must-have, build now.** If the audit is not through by Jan 22, launch with uploads as private (YouTube's rule for unaudited projects) and say so; switch to public on approval |
| Publish to TikTok (`social-tiktok`) | Content Posting API audit | 2-6 weeks | **Must-have, build now.** Unaudited: posts are private only; launch with "send to TikTok drafts / download" until approved |
| Publish to Instagram and Facebook (`social-meta`) | Business Verification + App Review | 2-6+ weeks | Build now, submit in week 3. Likely post-launch switch-on; download plus copy caption until then |
| Stream by account (`stream-oauth-connect`) | Google, Twitch, Kick apps; Meta and LinkedIn reviews | Minutes (Twitch, Kick) to months | YouTube and Twitch at launch; others keep manual RTMP keys, which already work |
| LinkedIn, X publishing | LinkedIn partner approval; X paid tier | Weeks to months; money | Post-launch |
| Paid plans (`prod-billing`) | Stripe activation + Tax | Days to 2 weeks | **Must-have at launch** if launch means charging. Plans and limits are built; billing is about 5-8 days. Fallback if Stripe is late: launch with Free only and caps on (`USAGE_ENFORCE`), open paid plans when live |
| Creator monetization (tips, memberships, Stripe Connect, paid webinars) | Stripe Connect approval, KYC, tax review | Weeks | Post-launch (P3) |
| Transcription quality at scale | GPU host or hosted speech API | Days | **Must-have**: everything downstream (clips, captions, AI writing) depends on it |
| Translation and AI voice | Paid translation API; licensed TTS | Days | Must-have to keep the features legally usable (unofficial endpoint and non-commercial model cannot ship); otherwise keep them in "not set up" at launch |
| Live captions, live translation, avatars, video AI | Streaming ASR vendor, GPU, vendor contracts | Weeks | Post-launch (P2-P3) |
| Stock media, trending sounds | API key or licence | Days to weeks | Post-launch (owner 2026-11-26: target later) |

---

## 5. Risks and mitigations

| Risk | Likelihood | Effect | Mitigation |
|---|---|---|---|
| Platform reviews (TikTok, Meta, YouTube audit) not approved by launch | High | Auto-publish, the headline feature, posts privately or not at all | Submit by Dec 18 with clean demos; answer reviewer questions within a day; launch with private/draft posting plus download and copy-caption; switch on per platform when approved |
| Holidays (Dec 21 to Jan 3) slow reviewers, lawyer, Stripe | High | Two weeks of calendar time lost on owner items | Everything with lead time is submitted before Dec 18; the build runs through the holidays on items that need no one |
| Real devices show problems mock browsers hid (iOS camera pause, Safari WebRTC, echo, CPU on 4K) | Medium-high | Guests cannot join or takes are damaged | Two device passes (weeks 4 and 6) plus beta; crash journal and segment uploads already keep footage; guest join without camera or mic works |
| Transcription on CPU is too slow and inaccurate | High if not replaced | Clips, captions and AI writing are poor | Decide B2 in week 1; hosted speech API is the quickest path; measure with `jobs.mjs` on staging |
| Hosting costs higher than planned (egress CPUs, LiveKit minutes, GPU) | Medium | Margins, surprise bills | Fill the cost model after the load test; plan caps (`USAGE_ENFORCE`) on from day one; Anthropic spend limit; LiveKit Cloud budget alerts |
| Lawyer finds consent or biometric issues | Medium | Wording or flow changes; possible feature switch-off by region | Questions already written; answers by Jan 8 leaves a week to change texts and flows before the freeze |
| Email lands in spam | Medium | Sign-up verification and invites fail; users cannot get in | Provider with SPF/DKIM/DMARC from week 1; warm up through staging and beta; watch bounce and complaint rates |
| Stripe activation delayed | Low-medium | No paid plans at launch | Free plan with caps at launch; paid plans on activation; billing tested in test mode by mid-December |
| Too much scope for the time (121 tracker items not started, about 46 dev-days of one-person capacity noted in November) | High | Not every P1-P3 item lands by Jan 31 | Build strictly by priority; parallel worktree agents (up to 3); feature freeze Jan 15 is a merge freeze, not a cut; what misses ships in the first releases after launch |
| `merge-prep` drift: features and security fixes on a branch not yet merged | Medium | Staging built from the wrong branch; lost fixes | Merge in week 1 and build staging only from `redesign-foundation` |
| CI not yet seen green on GitHub Actions | Medium | Regressions reach staging | Confirm the first green run in week 1; make the Chrome e2e job required before merging |
| Load reveals limits (sign-up 10/hour per address, join 30/hour per IP and link, office networks) | Medium | Webinar audiences or teams locked out | `TRUST_PROXY` set correctly; review limiter keys after the load test (STATE notes the join limiter for webinars) |
| Production secrets reused or leaked | Low | Account takeover, broken links on rotation | Separate secrets (section 2.5); secret manager; start-up warnings already flag missing ones |
| Single person on call after launch | High | Slow response to outages | Alert routing to the owner's phone for "page" alerts only; status page; known runbooks in `docs/OPS_MONITORING.md`; backups proven weekly |
| Third-party licences (RNNoise model, fonts, Coqui) | Low-medium | Must remove or replace a component | Review `backend/assets/rnnoise/SOURCE.txt` and model licences in week 2; Coqui replaced by B2 |

---

## Owner checklist by start date

| Start by | Action |
|---|---|
| Mon 2026-11-30 | Domain and DNS (A1) |
| Tue 2026-12-01 | Lawyer (A2); Google Cloud/YouTube project and Google sign-in client (A3, A7); TikTok app (A4); Meta Business Verification (A5); LinkedIn application (A6); Anthropic key (B3) |
| Wed 2026-12-02 | Email provider and DNS records (A8); Stripe activation (A9); hosting decision (B1) |
| Fri 2026-12-04 | AI provider decision: speech, translation, voice (B2) |
| Mon 2026-12-07 | Hosting accounts; R2 buckets and rules (B4); Sentry (B5); Twitch and Kick apps (B7) |
| Fri 2026-12-11 | Submit YouTube sensitive-scope verification (A3) |
| Mon 2026-12-14 | Uptime monitor (B6); X decision (B8); support tool (B9); beta list (B10); devices (B11); podcast directory accounts (B12) |
| Fri 2026-12-18 | Submit TikTok audit and Meta App Review with demo videos (A4, A5) |
| Mon 2026-12-21 | First real-device pass on staging |
| Mon 2026-12-28 | Production secrets and accounts |
| Fri 2027-01-08 | Lawyer answers in; Stripe live; beta invites out |
| Tue 2027-01-12 | Soft launch |
| Fri 2027-01-15 | Legal texts signed off; feature freeze |
| Fri 2027-01-22 | Code freeze; per-platform launch decision |
| Wed 2027-01-27 | Final production deploy |
| Sun 2027-01-31 | Launch |
