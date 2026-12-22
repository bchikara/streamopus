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
| Autopilot (Clipper, Publisher, Engager, meeting tools) | yes | no (drafts for approval) | yes | yes |
| Webinars, large meetings | yes | no | no | yes |
| People in one meeting (host included) * | 100 | 10 | 25 | 300 |
| Teammates besides the owner | 2 | 1 | 3 | 10 |
| People editing one edit at once *** | 10 | 3 | 10 | 25 |
| White label, custom domain | no | no | no | yes |
| "Made with Cue" on exports and clips | always | removable | removable | removable |
| AI writing per month (model cost) | $1 | $3 | $8 | $25 |
| Ask Cue agent tasks per month ** | 8 | 25 | 70 | 200 |
| AI avatar minutes | 1 | 5 | 20 | 60 |

The trial's caps count over the whole trial, not per calendar month (a trial across a month end does not get two allowances).

### Why these hour caps

From `reports/Cue infrastructure cost at scale.md` (managed stack as built, 1,000 users): a heavy user (10 live hours, 5 recorded) costs about $15 a month, two thirds of it live video. Units used here:

- a **live hour** about **$1.00** (video data + mixing/restream transcode),
- a **recorded hour** Cue processes about **$0.35** (transcription $0.17 to $0.26, clip renders, AI),
- **storage** $0.0185 per GB-month (R2).

With every cap used in full the worst-case monthly cost is Creator $15.4, Pro $26.6, Business $53.3, i.e. **about 45% gross margin at the monthly price** even for a user who maxes everything, and about 60% once the report's video cuts land (browser-mixed restream, self-hosted SFU). Typical users use far less, so blended margin is much higher. Yearly prices are lower (Creator $24, worst case 36%), still positive for the rare maxed user. A trial account costs at most about $5 even used in full, which bounds sign-up abuse. `utils/billing/__checks__/entitlement.check.ts` fails if a change to `plans.ts` drops any paid plan below 45% worst-case margin.

Live caps are the ones that matter (live video is two thirds of the bill); recording and storage caps are generous. Keep the caps stable: changing them is a pricing change, not a tuning knob.

## Show guests (added 2026-12-20, OWNER SIGN-OFF NEEDED)

Someone can be invited to one show (Library > a show > Share show) without joining the workspace (`services/access/guests.ts`, `models/ShowGuest.ts`; Descript, Figma and Frame.io give reviewers free seats and charge for editors).

- **Commenter guest: free, no seat.** Watches that show and comments. Added by owners, admins and editors.
- **Editor guest: one seat**, counted with "Teammates besides the owner" (`services/workspaceMembers.ts seatState` = members + pending invites + editor guests not already members, one per person however many shows). Only owners and admins add one; refused at a full plan only when `USAGE_ENFORCE` is on, like a member invite.
- **No AI features for guests** (owner default, as Descript): every AI route behind `requireActive('ai', ...)` answers 403 `guest-no-ai` to a guest on that show, whatever the plan. Guests never see the workspace's other shows, members, settings or connected accounts.
- Open: whether editor guests should instead be a cheaper add-on, and whether commenter guests should have a per-plan cap (today 50 guests per show).

## Ask Cue agent tasks (added 2026-12-20, OWNER SIGN-OFF NEEDED on the numbers **)

\*\* Suggested by the plan (`reports/AI agent that operates Cue.md`), not yet agreed by the owner: trial 8, Creator 25, Pro 70, Business 200 (`plans.ts agentTasks`); read-only 0. Re-price once real per-task cost comes out of the evals (`services/agent/__eval__`).

- **One pool.** A task is one Ask Cue run. Every model turn is metered under `agent` in the same monthly AI pool as AI writing (`aiWritingUsd`), so the dollar cap and the 45% margin rule above are unchanged; the task count is what people see ("tasks left"). Tasks left = the smallest of the month's tasks left, today's cap left (at most 20 a day, `AGENT_DAILY_MAX`) and what the pool left can hold at $0.15 a task (`AGENT_TASK_ESTIMATE_USD`). A typical task is about $0.11 on Sonnet 5.5 with caching (modelled, not measured).
- **Estimate, hold, settle (security review 2026-12-20).** At start the estimate is held (a pending usage row, the 24-hour hold); at the end only the part of it above what was really used comes back. Every model turn always counts against the pool, however the run ends. A run counts as a task unless it ended before any tool call succeeded (refused or failed at the start): a run the person stops, or that times out, after it did work counts. Every started run counts toward the day's cap. A stopped or timed-out run's waiting approvals expire, so nothing from it can be approved later. Per run: at most 12 model turns, 25 tool calls, 5 minutes and $0.60.
- **Refusals** (402, `code`): `read-only`, `plan-feature` (0 tasks), `agent-limit` (month), `agent-daily`, `ai-limit` (pool). Only with `USAGE_ENFORCE`, like every limit. `GET /api/agent/usage` gives the numbers.

## Meetings (added 2026-12-19, OWNER SIGN-OFF NEEDED on the numbers *)

\* Proposed by the builder, not yet agreed by the owner: Creator 10 (= `SMALL_MEETING_MAX`, every plan's floor), Pro 25 (where a meeting starts muted on entry, `QUIET_ENTRY_AT`), trial 100 ("Business-lite": large meetings, a third of Business), Business 300 (the middle of the phase 2 load test sizes 100/300/500 in docs/LARGE_MEETINGS.md, not yet run on real infrastructure; raise it once that test passes). Read-only accounts keep 10, so a lapsed account can still hold a small call. Field: `plans.ts meetingMaxParticipants`.

- **Size.** At most `meetingMaxParticipants` people in one meeting at once, host included, counted as everyone with a studio socket or connected to the meeting's LiveKit room, one per account (security review 2026-12-19: a token used straight against LiveKit still counts). When LiveKit cannot be read, nobody new gets in (503 `meeting-unavailable`; host and co-hosts still do). The plan is the meeting's payer's (its show's workspace owner, else its host), never a guest's: guests stay free. The host and co-hosts always get in; someone already in (a second tab, a reconnect) is not refused. No payer = nobody new gets in (fail closed). Checked at the join link (before a guest identity is made), admitting from the waiting room (first knock first; the rest keep waiting), the studio socket and the LiveKit token (`services/billing/meetingSeats.ts`). Two people arriving at the very same moment at one seat short may both get in.
- **What people see.** A guest gets one calm line, "This meeting is full", with Try again (join page card, or the studio's one-line stop); no plan talk. The host and co-hosts get one line in the room saying why ("Creator meetings hold up to 10 people. Choose a plan with bigger meetings to let more in.") with See plans (new tab).
- **Meeting tools on autopilot** (Linear, Jira, Asana, Slack, Notion after a meeting) are an autopilot feature: Pro, Business and the trial. Turning it on (`PATCH /api/connectors/:tool {autopilot: true}`) is refused 402 `plan-feature` on Creator or read-only (the connection is the person's own, so their own plan); each run asks the meeting's payer again at its start and skips quietly (info log, no retry) without it. Manual one-click actions stay on every plan that is not read-only. Meeting memory at the end of a meeting asks the language model only with autopilot (Creator keeps the notes and rule-based memory); a read-only payer gets nothing automatic (no memory build, no due-date reminder emails).
- Only with `USAGE_ENFORCE`, like every limit.

## Editing together (added 2026-12-20, OWNER SIGN-OFF NEEDED on the numbers ***)

\*\*\* Proposed by the builder from the co-editing load test (`docs/COEDIT_LOAD.md`), not yet agreed by the owner: Creator 3, Pro 10, Business 25, trial 10 (like Pro). Read-only keeps 3 (it cannot save anyway). Field: `plans.ts editorsPerEdit`. Today every cap is at or above the plan's whole team (owner plus teammates: trial 3, Creator 2, Pro 4, Business 11), so nobody on a team is turned away now; the cap is what keeps one edit healthy if teams grow (extra seats, bigger plans). Business 25 is the largest room the test kept every cut and stayed responsive with; past about 20 people all cutting at once, some saves need several merges in a row (see the doc).

- **What counts.** People (accounts) with the right to edit who have the edit open, one per person: a second tab never takes a second seat. Viewers and review-link guests never count. The plan is the edit's payer's (its show's workspace owner, else its maker), never the joiner's.
- **What people see.** The next editor opens the edit view-only with one line in the editor's status: "3 people are editing, the most at once. You can edit when one leaves." When someone leaves, the room says a seat is free, waiting editors join again (first come, first served) and the one who gets it sees "A spot opened: you can edit this now." No plan talk, no dialog. A save from someone without a seat while the edit is full is refused 403 `editors-full` (the editor never sends one; this stops a script or a stale tab).
- **Where.** `utils/editSeats.ts` (pure rules), `services/editSeats.ts` (cap from the payer's plan, seat holders across instances), `socket/handlers/editRoomHandlers.ts` (join, `edit:seat-free`), `controllers/editController.ts saveEdit`. Two people arriving at the very same moment at one seat short may both get in (same accepted race as meetings). Check `services/__checks__/edit-seats-db.check.ts`; e2e `e2e/coedit-seats.spec.ts` (needs USAGE_ENFORCE=1).
- Only with `USAGE_ENFORCE`, like every limit.

## Migration of existing accounts (release of this change)

- **Paying accounts keep their plan**: a live Stripe subscription, a plan set by staff (`User.plan` not `free`), or an active comp. Pro's price change ($59 to $49) applies through Stripe only to new prices; existing subscribers stay on their Stripe price until the owner migrates them (Stripe prices are immutable).
- **Every other existing account gets a full 14-day trial that starts at its first sign-in after the release** (`services/lifecycle/activity.ts` sets `User.trialEndsAt` once). Until then it counts as a trial with all 14 days left, gets no trial emails and is never locked. Reasoning: nobody loses access on release day without warning, and dormant accounts are not mailed or locked while away; the clock starts when they come back and see the banner.
- An account that once had a subscription that has ended does not get a new trial; it is read-only until it pays.
- Comped and white-label workspaces follow their payer as before.

## After read-only: cleanup

Files are kept at least `TRIAL.keepDays` (90). With `READONLY_CLEANUP=true` (off by default; the owner turns it on after the legal retention text says so), an account read-only for 90 days is emailed (`readonly_cleanup_warning`), and 7 days after that email its recordings move to the Trash, where the Trash's own 30 days apply before they are deleted for good. Paying at any point stops it (and restoring from the Trash works). Without the flag nothing is ever moved.

## Where it is enforced (server side)

Pure rules: `utils/billing/entitlement.ts` (state, refusals, features), `utils/billing/trialMail.ts` (email windows). Account reads: `services/billing/entitlements.ts`. Payer of a resource: `services/billing/payers.ts`. Route guards: `middleware/planGate.ts` (`requireActive(action, PAYER.x)`, `requireFeature(feature, PAYER.x, when)`). Session work: `services/billing/sessionGate.ts` (record start and countdown in `socket/handlers/recordingHandlers.ts` / `takeControlHandlers.ts`, go live in `controllers/livekitController.ts`). Usage refusers (`services/usage.ts refuseAi/refuseStream/refuseStorage`, `services/llm planCap`) answer with the read-only words. Background autopilot (`services/publisher/run.ts`, `services/engage/engine.ts`) falls back to drafts when the payer lacks autopilot.

Gated routes: record start, countdown, go live (`/livekit` stream start, `/social/live/prepare`), exports (`/edits/:id/exports`), clip renders, fit, audiogram, auto-frame, clip detection, directed clips, moments, transcripts, translations, AI audio enhance, chapters, metadata, repurpose, edit assist, retakes refine, posts, retries, drips, Publisher run and approvals, Engager drafts and sends, sentiment, new sessions, session and workspace invites, uploads (`refuseStorage`), new multitrack takes. Features: autopilot on (`/social/publisher/accounts/:id` mode auto, `/engage/accounts/:id/settings` autopilot on), webinar setup (`/webinars/session/:sessionId`), meeting tools autopilot on (`/connectors/:tool`). Meeting size and what runs after a meeting: `services/billing/meetingSeats.ts` (pure rules `utils/billing/meetingPlan.ts`), see "Meetings" above. Checks `utils/billing/__checks__/meeting-plan.check.ts`, `services/billing/__checks__/meeting-plan-db.check.ts`; e2e `e2e/meeting-full.spec.ts`.
