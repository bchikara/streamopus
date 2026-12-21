# Product analytics

Tracker item `prod-product-analytics`. Built 2026-11-30. The goal is to know at launch whether creators **activate** (reach a first finished recording) and **come back**.

## How it works

- **One catalogue:** `backend/src/utils/analytics/catalogue.ts`. Every event and its properties are listed there. Anything else is refused at runtime and by the check.
- **Server helper:** `track(userId, event, props, { dedupeKey? })` and `trackForShow(projectId, ...)` (credited to the show's owner) in `backend/src/services/analytics/track.ts`. They are fire and forget: they never throw and never slow the action.
- **Browser helper:** `track(event, props)` in `frontend/lib/analytics/track.ts`. It posts to `POST /api/analytics/events`, which accepts only the catalogue's client events (`frontend/lib/analytics/events.ts` mirrors them). The browser loads no analytics script and stores nothing for analytics.
- **Provider:** PostHog capture API over plain fetch (`services/analytics/provider.ts`, request body in `utils/analytics/capture.ts`). Events carry `$ip: null`, `$geoip_disable` and `$process_person_profile: false`. A `dedupeKey` becomes a fixed event uuid, so a retried job is stored once.
- **Settings:**

  | Variable | Default | Effect |
  |---|---|---|
  | `ANALYTICS_KEY` | empty | PostHog project API key. Empty means analytics is off and every call is a no-op. |
  | `ANALYTICS_HOST` | `https://eu.i.posthog.com` | EU cloud. Use `https://us.i.posthog.com` for the US, or a self-hosted address. |
  | `ANALYTICS_DEBUG` | false | Logs every accepted event (`Analytics event`), for local checks. Sends nothing without a key. |

## Privacy rules (enforced)

- The person is identified only by their **account id**, sent as `distinct_id` and never as a property.
- A property is a **number, a yes/no value or one word from a fixed list**. There is no free-text type, so no name, email, title, transcript, link or IP can be sent.
- **No cookies or browser storage**, which keeps the cookie page's "no banner" position (`frontend/components/tape/legal-content.tsx`).
- **Opt-out:** Settings > Privacy & data > "Share product usage" (`PUT /api/analytics/preference`, `User.analyticsOptOut`). Every event checks it before sending. The browser endpoint drops events from a browser that sends Global Privacy Control (`Sec-GPC: 1`). Guest accounts are never counted.
- Legal: `docs/legal/DATA_RETENTION.md` section 8 and Gap 3; privacy draft sub-processor row (`legal-privacy-detail.tsx`); OPEN_QUESTIONS 8 (opt-out vs opt-in for the EU and UK).
- **Check:** `backend/src/services/analytics/__checks__/analytics-catalogue.check.ts` (in `scripts/run-checks.mjs`). It fails when:
  - a `track()` call uses an event that is not in the catalogue, or sends it from the wrong side;
  - a call's property keys differ from the catalogue's;
  - a literal value has the wrong type;
  - a catalogue key looks like personal data;
  - the browser list drifts from the server's;
  - a catalogue event is sent nowhere.

## Events

| Event | Sent from | Where | Properties |
|---|---|---|---|
| `signed_up` | server | `authController` signup, `oauthController createSocialAccount` | `method`: email, google or github; `via`: direct, referral (a referral link), badge ("Made with Cue") or guest_end (the guest end screen), first touch within 30 days (gap-growth-loops) |
| `studio_created` | server | `projectController.createProject` | none |
| `recording_started` | server | `socket/handlers/recordingHandlers` start-recording (host credited, once per take) | `audio_only`, `rehearsal` (yes/no) |
| `recording_finished` | server | `queues/takeAssemblyQueue announce` once the take is ready (show owner, once per take) | `minutes` |
| `export_finished` | server | `services/export/exportStore endExport` ready (once per export) | none |
| `clip_rendered` | server | `queues/clipRenderQueue finalizeRenderSuccess` (first render of a clip) | `formats` (count) |
| `post_published` | server | `services/social/runPost` published or TikTok inbox (once per post) | `platform`: youtube, tiktok, instagram, facebook, linkedin or x; `inbox` (yes/no) |
| `went_live` | server | `services/usage openStreamRun` (once per stream output, so a 16:9 + 9:16 show counts 2) | none |
| `invite_sent` | server | `inviteController.sendInvites` | `people` (count); `role`: guest or producer |
| `guest_joined` | server | `sessionEntryController`, a guest's first join to a session (host credited) | none |
| `plan_changed` | server | `services/billing/webhookStore saveAccount` (Stripe webhook and grace sweep) | `from`, `to`: free, creator, pro or business; `upgrade` (yes/no) |
| `email_verified` | server | `authController.verifyEmail`, `passwordController` reset (first time only; Google and GitHub sign-ups count as verified at sign-up) | none |
| `media_added` | server | `services/uploadRecordingService createRecordingFromFile` (uploads, phone, link and cloud imports; not AI avatar renders; once per take) | `video` (yes/no) |
| `post_scheduled` | server | `services/social/posts createPosts` (composer, Publisher, public API) | `posts` (count) |
| `agent_task_run` | server | `services/agent/runs finish`, when the run counted as a task (once per run) | none |
| `went_read_only` | server | `services/billing/trialPass` (hourly), within two days of the account turning read-only | `reason`: trial_ended or plan_ended |
| `app_opened` | browser | `app/dashboard/layout.tsx`, signed-in hosts (once a day per account, deduplicated by the server) | none |
| `invite_link_copied` | browser | `components/tape/invite/InviteSheet.tsx` "Copy invite message" or "Copy link" | `role`: guest or producer |

### Trial funnel (owner dashboard)

Tracker item `grow-funnel-analytics`. Admin > Trial funnel (`/admin?tab=funnel`, staff only through the admin console gate; every read audited as `funnel.view`).

- **Steps:** signed up -> email verified -> first recording or upload -> first clip -> first post scheduled or published -> invited a guest -> ran an Ask Cue task -> active on trial day 7 or later (any tracked activity on days 7-13) -> paid (first paid plan kept). Read-only (trial ended without paying, or a paid plan ended) is shown apart as the churn outcome.
- **Store:** `models/FunnelProgress.ts`, one row per account: the first time of each step, the sign-up method and source (`via`), the first paid plan. Dates and fixed words only. `track()` writes it for funnel events (`utils/analytics/funnelRules.ts FUNNEL_EVENTS`) after the same consent check as PostHog, and works without `ANALYTICS_KEY`. Each step is a conditional write on a missing field, so repeats and retried jobs change nothing. Accounts made before the funnel shipped have no row and are not counted. Guests and accounts that opted out are never written; opting out and deleting the account remove the row; the data download has it as `trialFunnel`.
- **Dashboard:** `GET /api/admin/funnel?weeks=4..52&via=direct|referral|badge|guest_end` (`services/analytics/funnel.ts loadFunnel`, numbers only): share of sign-ups per step, conversion from the step before, median time between them, the biggest drop, weekly cohorts (Monday, UTC), trial to paid by plan (out of trials that ended or paid), read-only count, counts per source. Export CSV is built in the browser (`frontend/lib/admin/funnelView.ts`).
- **Checks:** `utils/analytics/__checks__/funnel-rules.check.ts` (pure), `services/analytics/__checks__/funnel-db.check.ts` ('db'), frontend `lib/admin/__checks__/funnel-view.check.mjs`; e2e `e2e/admin-funnel.spec.ts`.

### To add once other branches land

Add each to the catalogue first, then call `track()`. The check enforces the order.

- **Meetings** (`mtg-*`, meeting memory): `meeting_started` {people}, `meeting_notes_ready` {minutes}, `action_items_created` {count}, `memory_searched` {} (never the query text).
- **Audio enhance** (`ai-audio-enhance`): `audio_enhanced` {minutes, preset: fixed list}.
- **Alert sources** (`show-events-alerts`): `alert_source_connected` {source: twitch, youtube, streamlabs or streamelements}, `alert_shown` (counts per stream only, never viewer names or messages).
- **AI writing / clip scoring** (`viral-llm-scoring`, `ai-repurpose-text`): `ai_text_generated` {kind: fixed list}, `clips_detected` {count, detector: fixed list}.
- **Webinars and podcasts**: `webinar_created`, `podcast_episode_published` (no titles).

## What the owner should watch

These are set up in PostHog as insights. A day is a UTC day, and a week is 7 days from sign-up.

1. **Activation rate (the headline):** the share of new accounts with `recording_finished` within **7 days** of `signed_up`. Funnel: `signed_up` → `studio_created` → `recording_started` → `recording_finished`. The biggest drop between steps shows where to work next.
2. **Time to first recording:** the median time from `signed_up` to the first `recording_finished`.
3. **Deep activation (the reason Cue exists):** an activated account that, within 14 days of sign-up, also reaches `clip_rendered`, `export_finished` or `post_published`.
4. **Collaboration:** the share of activated accounts with `invite_sent` or `invite_link_copied`, then `guest_joined`.
5. **Retention:**
   - **Week-1 retention:** the share of sign-ups with `app_opened` on any day 7-13 after sign-up.
   - **Week-4 retention:** the same for days 28-34.
   - **Weekly active creators (WAC):** distinct accounts with `recording_started` in the week. This is the north-star usage number: opening the app is not making content.
6. **Monetisation:** `plan_changed` with `upgrade = true`, as a share of activated accounts and by `to`. `plan_changed` with `to = free` is churn.

Suggested launch targets (assumptions to revisit after two weeks of data): activation at least 40%, week-1 retention at least 30%, week-4 at least 15%.

## Owner decisions

- **Provider and region:** PostHog EU cloud (the default; free tier of 1M events a month), PostHog US, or self-hosted. The code works with any of them through `ANALYTICS_HOST`.
- **Key:** create the project, copy the project API key into `ANALYTICS_KEY` on staging, then production. In the project settings, set data retention to 12 months and turn off session replay and autocapture (Cue sends none, but they should stay off).
- **Consent model:** today it is on with an opt-out. If the lawyer says EU and UK users need opt-in (OPEN_QUESTIONS 8), store `analyticsOptOut: true` by default for those accounts. `track()` already respects it.
- **Deletion:** removing a deleted account's events from PostHog is manual today (DATA_RETENTION Gap 3).
