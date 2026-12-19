# Pricing, trial and read-only (owner decision 2026-12-19)

The numbers live in ONE place: `backend/src/config/plans.ts` (`PLANS`, `TRIAL`, `SMALL_MEETING_MAX`). The pricing page, Settings > Plan, upgrade dialogs, emails and every server gate read them from there (`GET /api/billing/plans`, `GET /api/billing`, `GET /api/billing/access`). This page explains them; if the two ever disagree, `plans.ts` wins and this page is wrong.

## The rules

- **No free plan.** Every new account starts a **14-day trial of the whole product, no card**: studio, AI clips, publishing, autopilot, webinars, large meetings, 4K, within the trial caps below.
- Trial exports end with the **"Made with Cue" end card**; trial clips carry a **small "Made with Cue" label** (bottom left, inside the platforms' safe zone). Any paid plan removes both (a paid plan may still keep the public-page badge on, its choice).
- **After the trial without paying, the account is read-only**: sign in, watch, download everything (including Download all my content). Recording, going live, exports, clip renders, publishing, AI jobs, uploads, new sessions and invites are refused with a calm 402 `read-only` and a "Choose a plan" path. Files are kept **at least 90 days**. A paid plan that ends (cancelled, or a failed payment past the grace period) is read-only the same way.
- **Guests are always free.** Every gate checks the account that pays for the resource (the show's workspace owner, or its maker; a session's show or host), never the person pressing the button, so a guest's or producer's own trial never matters.
- Enforcement follows `USAGE_ENFORCE` (on in production), like every other limit. The trial clock, banners and emails run regardless.

## Plans and caps

| | Trial (14 days) | Creator | Pro | Business |
|---|---|---|---|---|
| Price per month (monthly / yearly) | free, no card | $29 / $24 | $49 / $39 | $99 / $79 |
| Live hours (streamed) | 3 per trial | 10 / month | 15 / month | 30 / month |
| Recording hours (recorded and processed by AI) | 5 per trial | 10 / month | 20 / month | 40 / month |
| Storage | 20 GB | 100 GB | 250 GB | 500 GB |
| Quality | 4K 30 fps | 1080p 30 fps | 4K 60 fps | 4K 60 fps |
| Autopilot (Clipper, Publisher, Engager) | yes | no (drafts for approval) | yes | yes |
| Webinars, large meetings | yes | no | no | yes |
| Teammates besides the owner | 2 | 1 | 3 | 10 |
| White label, custom domain | no | no | no | yes |
| "Made with Cue" on exports and clips | always | removable | removable | removable |
| AI writing per month (model cost) | $1 | $3 | $8 | $25 |
| AI avatar minutes | 1 | 5 | 20 | 60 |

The trial's caps count over the whole trial, not per calendar month (a trial across a month end does not get two allowances).

### Why these hour caps

From `reports/Cue infrastructure cost at scale.md` (managed stack as built, 1,000 users): a heavy user (10 live hours, 5 recorded) costs about $15 a month, two thirds of it live video. Units used here:

- a **live hour** about **$1.00** (video data + mixing/restream transcode),
- a **recorded hour** Cue processes about **$0.35** (transcription $0.17 to $0.26, clip renders, AI),
- **storage** $0.0185 per GB-month (R2).

With every cap used in full the worst-case monthly cost is Creator $15.4, Pro $26.6, Business $53.3, i.e. **about 45% gross margin at the monthly price** even for a user who maxes everything, and about 60% once the report's video cuts land (browser-mixed restream, self-hosted SFU). Typical users use far less, so blended margin is much higher. Yearly prices are lower (Creator $24, worst case 36%), still positive for the rare maxed user. A trial account costs at most about $5 even used in full, which bounds sign-up abuse. `utils/billing/__checks__/entitlement.check.ts` fails if a change to `plans.ts` drops any paid plan below 45% worst-case margin.

Live caps are the ones that matter (live video is two thirds of the bill); recording and storage caps are generous. Keep the caps stable: changing them is a pricing change, not a tuning knob.

## Migration of existing accounts (release of this change)

- **Paying accounts keep their plan**: a live Stripe subscription, a plan set by staff (`User.plan` not `free`), or an active comp. Pro's price change ($59 to $49) applies through Stripe only to new prices; existing subscribers stay on their Stripe price until the owner migrates them (Stripe prices are immutable).
- **Every other existing account gets a full 14-day trial that starts at its first sign-in after the release** (`services/lifecycle/activity.ts` sets `User.trialEndsAt` once). Until then it counts as a trial with all 14 days left, gets no trial emails and is never locked. Reasoning: nobody loses access on release day without warning, and dormant accounts are not mailed or locked while away; the clock starts when they come back and see the banner.
- An account that once had a subscription that has ended does not get a new trial; it is read-only until it pays.
- Comped and white-label workspaces follow their payer as before.

## After read-only: cleanup

Files are kept at least `TRIAL.keepDays` (90). With `READONLY_CLEANUP=true` (off by default; the owner turns it on after the legal retention text says so), an account read-only for 90 days is emailed (`readonly_cleanup_warning`), and 7 days after that email its recordings move to the Trash, where the Trash's own 30 days apply before they are deleted for good. Paying at any point stops it (and restoring from the Trash works). Without the flag nothing is ever moved.

## Where it is enforced (server side)

Pure rules: `utils/billing/entitlement.ts` (state, refusals, features), `utils/billing/trialMail.ts` (email windows). Account reads: `services/billing/entitlements.ts`. Payer of a resource: `services/billing/payers.ts`. Route guards: `middleware/planGate.ts` (`requireActive(action, PAYER.x)`, `requireFeature(feature, PAYER.x, when)`). Session work: `services/billing/sessionGate.ts` (record start and countdown in `socket/handlers/recordingHandlers.ts` / `takeControlHandlers.ts`, go live in `controllers/livekitController.ts`). Usage refusers (`services/usage.ts refuseAi/refuseStream/refuseStorage`, `services/llm planCap`) answer with the read-only words. Background autopilot (`services/publisher/run.ts`, `services/engage/engine.ts`) falls back to drafts when the payer lacks autopilot.

Gated routes: record start, countdown, go live (`/livekit` stream start, `/social/live/prepare`), exports (`/edits/:id/exports`), clip renders, fit, audiogram, auto-frame, clip detection, directed clips, moments, transcripts, translations, AI audio enhance, chapters, metadata, repurpose, edit assist, retakes refine, posts, retries, drips, Publisher run and approvals, Engager drafts and sends, sentiment, new sessions, session and workspace invites, uploads (`refuseStorage`), new multitrack takes. Features: autopilot on (`/social/publisher/accounts/:id` mode auto, `/engage/accounts/:id/settings` autopilot on), webinar setup (`/webinars/session/:sessionId`). Not enforced yet on the server: the large-meeting size (`largeMeetings`, `SMALL_MEETING_MAX`).
