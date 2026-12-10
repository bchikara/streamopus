# UX & Product Improvement Backlog

Two-persona audit of Cue (2026-07-12): first as a **user** walking the real flows, then as a **UX/product designer** auditing against enterprise-grade patterns (Linear, Notion, Figma, Riverside, Loom). Every finding is grounded in the actual code (file refs inline). Prioritized list at the bottom.

**Last re-audit: 2026-11-25** (static, one-product pass over the ~30 features merged on `merge-prep`; see the section below). Previous: **2026-07-12** — `ux-auditor` verified **P0-1 FIXED** (commit `14b19b411` + follow-up): zero fake data reachable from `/dashboard`; demo confined to `/preview/dashboard` and labeled. Verdict: *"The dashboard home is now honest."* New finding promoted to **P0-1b**: the Settings area was the last dishonest surface — dead Upgrade CTA and `#` links fixed same-day; **non-persisting settings toggles remain open**.

**The connecting insight:** the biggest UX problem isn't design — it's *fiction*. Several screens perform features that don't exist (fake data presented as real). For a product whose category runs on trust ("your recording is safe with us"), honesty design is the highest-leverage fix and the cheapest.

---

## 2026-11-25 — One-product pass over the merged features (tracker `prod-ux-polish`)

Static audit (code only, no browser) of the ~30 features built in parallel on 2026-11-24/25: countdown/pause, tile photo, teleprompter share, chapters, audiograms, Studio sound, overlay link, backup copy, review comments/links, workspaces, polls/Q&A, stream graphics, media playback, webinar registration, asset library, a11y, activity/approvals, podcasts, rehearsal/attendee controls, retakes, version compare, onboarding, presenter/annotation, quote cards, meeting mode, soundboard, phone/link import, clip hooks, thumbnails, whiteboard, clip signals. Lens: does it read as one product (same words, same buttons, same states, same places)?

**Verdict:** the features individually follow the tape system well (shared `Sheet` for every new studio panel, `EmptyState`/`RowsSkeleton`/`LoadFailed` in most lists, calm "not set up" AI lines, no old `cue-*` surfaces). What breaks the "one product" feel is accumulation: the studio rail now has 8 tabs, the Library 5, a session 6 tabs plus up to 5 stacked buttons, and each feature invented its own confirm button, copy label and error colour.

### Fixed in this pass
- **One danger button.** `BTN_DANGER` / `BTN_DANGER_SM` added to `components/tape/ui.ts`; `ConfirmDialog`, delete session, delete edit (Library and take card), delete poll, delete episode, delete podcast and delete asset now use it. Podcast confirms had no focus ring; asset delete was a white button when the file was unused (still a permanent delete).
- **Inline confirm order.** Destructive action first, then Keep (session, edit, episode, podcast, asset all did this); the poll confirm was reversed.
- **No browser `confirm()`.** Quote card delete and "Sign out everywhere" used `window.confirm` (blocks the page, looks like another app); both use `useConfirm` now. `e2e/quote-graphics.spec.ts` updated to click the dialog.
- **"Copy link" for links.** Overlay link, review share link and studio invite links said "Copy"; every other link copy says "Copy link" ("Copy" stays for copying text: transcripts, metadata, error details).
- **AI line wording.** Quote ranking said "not set up yet"; every other AI line says "not set up on this server". Aligned (e2e assertion updated).
- **Error text colour.** Stream health, the stream report and New podcast wrote errors in `#FF3B1F` (3.3:1 on white, fails 4.5:1); podcasts used a third red `#B42A12`. All use `#C42A14`, the checked error text colour.
- **Phones.** The Library's five-way switch and the studio rail (8 tabs for a host, ~380 px) pushed the page wider than a 375 px phone; both scroll sideways inside their own pill now.
- Emoji in `MediaSidebar` log lines removed; `SessionPage` imports the shared `FOCUS` instead of a local copy.

### Fixed in the follow-up pass (2026-11-27, U1-U11)
- **U1** Studio rail shows People, Chat, Scenes, Show; Sounds, Polls and Q&A, Whiteboard and Stream health open from a "More" tab's menu (labels = panel titles; "Health" panel renamed "Stream health"). Menu button pattern shared as `lib/a11y/useMenu.ts`. e2e opens them through `e2e/support/studioPanels.ts` `openMorePanel`. The guest dock keeps its own 3 tabs (People, Chat, Q&A).
- **U2** Session Overview: one main action (Review moments when some wait, else Edit) plus a "Make" menu (Thumbnail, Quote card, Audiogram; `SessionMake.tsx`). "Get the files" (duplicate of the Files tab), the long file explanation and the stream reports left the side column (reports moved to the Files tab).
- **U3** Library: Meetings shows only once the account has a meeting (or on a `?tab=meetings` link); Podcasts sits last, past a divider, described as publishing.
- **U4** Podcasts, Assets (and the asset picker), the approval panel, the thumbnail designer and the review page render the shared `LoadFailed` (`failureOfStatus` added to `lib/net/loadError.ts`).
- **U5** One `states/NotSetUp.tsx` (`NotSetUp` / `notSetUpLine`): "{what} is/are not set up on this server yet. {fallback}". Used for AI writing, AI review, AI ranking, AI hook writing, AI title ideas, AI voices (voiceover and dub), translation, email. Existing e2e assertions still match.
- **U6** Rule written in `ui.ts`: dialogs and inline forms put the secondary action first and the main action last, on the right. New podcast and Quote designer reordered; comment composer's Cancel uses `BTN_SECONDARY`; poll composer already matched.
- **U7** The safe answer to a delete is "Keep" everywhere: inline confirms ("Keep it" gone) and `ConfirmDialog` (defaults to Keep when the confirm label starts with Delete/Remove). `e2e/asset-library.spec.ts` updated.
- **U8** Booking form: an "Audience registration" option for recordings; a new booking with it ticked opens its registration page after saving, a saved booking links to it.
- **U9** "Make a thumbnail" is now "Thumbnail" in the Make menu (test id `take-thumbnail` kept).
- **U10** `STUDIO_SHEET_WIDTH` (380 px) in `ui.ts`, the default for every docked `Sheet`; per-panel widths removed.
- **U11** `ICON_BTN` (44 px) and `ICON_BTN_SM` (36 px, 44 px on touch) in `ui.ts`, replacing the hand-made outlined circle buttons (webinar field remove, overlay link show/hide, schedule row menu, guest top bar, support chat, notification bell, studio top bar More, audiogram play); the transcript "Jump to latest" uses `BTN_SECONDARY`.

Still needs a browser (integration run): the More menu's position on a 375 px phone and next to the rail, and focus return after picking a panel.

### Open, ranked by impact (all U items fixed 2026-11-27, kept for the record)

| # | Finding | Evidence | Proposal | Size |
|---|---|---|---|---|
| U1 (FIXED) | **Studio rail: 8 tabs for a host** (People, Chat, Sounds, Scenes, Show, Q&A, Board, Health). Meet/Zoom keep 3-5 visible and overflow the rest. Labels also disagree with panel titles: "Q&A" opens "Polls and Q&A", "Board" opens "Whiteboard", "Health" is vague. | `components/studio/SidebarIconRail.tsx:26` | Keep People, Chat, Scenes, Show visible; move Sounds, Q&A, Board, Health into a "More" tab that opens a menu (last-used one promoted to the rail). Not done here: `e2e/studio-whiteboard.spec.ts:36`, `stream-health.spec.ts:56`, `studio-polls-qa.spec.ts:30` click those as `role=tab` by name, so the specs change with it. Rename "Health" to "Stream health" at the same time. | M |
| U2 (FIXED) | **Session page density.** 6 tabs + 3 header buttons + up to 5 stacked buttons in the Overview aside (Review moments, Edit, Get the files, Make a thumbnail, Sync) + stream reports. Quote cards live under Moments, the whiteboard export under Files. | `components/tape/library/SessionPage.tsx:82-94,115-122,157-170` | One main action in the aside (Review moments or Edit), the rest in a "Make" menu (Thumbnail, Quote card, Audiogram). Give Quote cards and Audiograms one "Graphics" section in Moments with a heading. | M |
| U3 (FIXED) | **Library has 5 views of different kinds.** Sessions/Edits/Assets are your material; Podcasts is a publishing destination; Meetings is a different product (transcripts only). | `components/tape/library/LibraryPage.tsx:114` | Keep Sessions, Edits, Assets. Move Podcasts beside publishing when that area exists; show Meetings only once the account has one (it starts empty for most creators). | S |
| U4 (FIXED) | **Load errors said four ways.** `LoadFailed` ("Couldn't load your X." + Try again) is the standard, but Podcasts ("Your podcasts could not be loaded."), Assets ("Could not load your library."), the approval line, the thumbnail designer ("Couldn't load this ...") and the review page each write their own. | `podcasts/PodcastsView.tsx:64`, `library/assets/AssetsView.tsx:67`, `approvals/ApprovalPanel.tsx:130`, `thumbnails/ThumbnailDesigner.tsx:98` | Return a `LoadError` from those APIs (`failureOf`) and render `LoadFailed`. | S |
| U5 (FIXED) | **AI "not set up" line has 3 shapes**: "X is not set up on this server yet.", "X is not set up on this server, so Cue can't Y here yet.", "X is not set up on this server, so these come from ...". | `TakeMetadata.tsx:132`, `MeetingNotes.tsx:28`, `RetakesView.tsx:48`, `DesignPanel.tsx:66`, `ClipExtras.tsx:72`, `SessionTranscript.tsx:95` | One `<NotSetUp what="AI writing" fallback="..."/>` component: "{what} is not set up on this server yet. {fallback}". Update e2e text assertions in the same commit. | S |
| U6 (FIXED) | **Inline form button order differs.** Modals put Cancel left, main right (`ConfirmDialog`, `EpisodeDialog`). Inline forms mix: New podcast and Quote designer put the main action first, the comment composer and poll composer put Cancel first. | `podcasts/PodcastsView.tsx:47`, `library/QuoteDesigner.tsx`, `review/CommentComposer.tsx`, `interact/PollComposer.tsx` | Write the rule into `ui.ts`: dialogs Cancel then main (right); inline forms main then Cancel; inline confirms destructive then Keep. Then align the outliers. | S |
| U7 (FIXED) | **"Keep" / "Keep it" / "Cancel"** as the safe answer to a delete. | `SessionActions.tsx:57` (Keep it), `EditListRow.tsx:101` (Keep), `AssetDetail.tsx` (Keep it), `ConfirmDialog` (Cancel) | Use "Keep" in inline confirms; "Cancel" stays in modal footers. | XS |
| U8 (FIXED) | **Webinar registration only reachable from the booking's "More" menu.** Booking a webinar never mentions it; nothing on Today. | `schedule/SchedulePage.tsx:86` | A "Registration" switch in the booking form when kind is webinar, with a link to the page once on. | S |
| U9 (FIXED) | **Thumbnail entry named two ways.** "Make a thumbnail" (session) vs "Thumbnail" (edit menu, moment row, export row icon). | `SessionPage.tsx:85`, `EditListRow.tsx:121`, `SessionMoments.tsx:94`, `ExportRow.tsx:167` | "Thumbnail" everywhere (noun, like the other menu items), or fold into the U2 "Make" menu. `take-thumbnail` test id unaffected. | XS |
| U10 (FIXED) | **Studio sheet widths differ** (Whiteboard 360 px, Q&A/Show/Health 380 px) so the stage jumps when switching tabs. | `whiteboard/WhiteboardPanel.tsx:55` vs `interact/InteractPanel.tsx:84` | One `STUDIO_SHEET_WIDTH` constant. | XS |
| U11 (FIXED) | Hand-made button variants remain in a few new spots (comment time chip, transcript "Jump to now", form-field remove buttons). Harmless but not from `ui.ts`. | `review/CommentComposer.tsx:48`, `meeting/TranscriptPanel.tsx:85`, `webinar/FieldsEditor.tsx:35` | Add an `ICON_BTN` (44 px outlined circle) to `ui.ts`; it is the most repeated one-off. | S |

Not checked here (needs a browser, owned by the integration run): focus order inside the new sheets, how the 8-tab rail and the Library switch actually look at 375 px after this change, and live behaviour of countdown/pause with the new danger styles.

---

## Persona 1 — The User

*Maya, weekly podcaster, pays ~$70/mo across Riverside + Descript + Buffer. Saw "record once, distribute everywhere" and signed up.*

### Her first session, and where she flinches

| # | Moment | What happens | Evidence |
|---|---|---|---|
| 1 | First login | Dashboard greets her as **"Maya Okafor"** with a fake live show ("Weekly show · streaming to 4 platforms · 1.2k") and mock upcoming/clips. She has recorded nothing. First thought: "is this someone else's account?" **Trust broken in minute one.** | `components/cue/dashboard/Overview.tsx:27-94` — hardcoded `user={{name:'Maya Okafor'}}`, `UPCOMING`, `CLIPS` consts |
| 2 | Recording | Record → lobby → room is smooth (fixed in flow-audit). But mid-recording there is **zero safety reassurance** — no per-participant upload health, no "your audio is recorded locally" badge. Refresh genuinely loses everything (single-blob model). | `LAUNCH_READINESS.md` §4.3/4.4 — spec'd, never built |
| 3 | Stopping | No "uploading — don't close this tab" guard; then a dead redirect with no guidance on what happens next. | no `beforeunload` in `RecordingContext`/`useHostSession` |
| 4 | Clips (the reason she came) | Grow says "3 clips found · virality 94". Clicks Review → **fake**. Churn moment. | `app/dashboard/grow/page.tsx:21` "All data is MOCK" |
| 5 | Publishing | "Connect account" is mock; she downloads and uploads to YouTube manually — the exact workflow the product promised to kill. | `CreateSessionModal.tsx:308` local-state "connected" |
| 6 | Next week's episode | Schedule flow is genuinely good (2 required steps) but **no "repeat weekly"** — a weekly show must be recreated every week forever. | `backend/src/models/Session.ts` — no recurrence fields |
| 7 | Her guest | Join link works, but no calendar invite (.ics), no tech-check, and after the session no "claim your recording / start your own show." Guests are free distribution left on the table. | `app/join/[token]/page.tsx` — no signup CTA |
| 8 | A week later | No email that the transcript finished, no digest — no reason to return except memory. | no lifecycle email surface |

### Maya's list (her words)
- "Don't show me fake data — show me *my* stuff or teach me"
- "Prove my recording is safe" (upload bars per person, crash recovery, close-tab warning)
- "Repeat weekly" on sessions
- Calendar invites + guest tech-check
- Email me when processing/clips are done
- Real publishing, or don't advertise it
- Keyboard shortcuts in the room (M = mute), Cmd+K to find anything
- Let my guest join from a phone

---

## Persona 2 — UX / Product Designer

### A. Trust & data-safety UX (for a recording product, this IS the product)
1. **Recording assurance system**: local-recording badge, per-participant upload progress, `beforeunload` guard while uploading, crash-recovery banner. (LAUNCH_READINESS §4.3/4.4.)
2. **Honesty design**: every mock surface (Grow, Analytics, Hosting, publisher connect) gets a "Preview — coming soon" label + **waitlist button**. Converts distrust into a demand signal that also prioritizes the roadmap.

### B. Activation (funnel: signup → first recording → first clip → first publish)
3. Kill the fake Overview → new-user state = **activation checklist** (the Grow page's `STEPS` pattern is the right UI — make it real, move it home).
4. **Demo studio**: pre-loaded sample recording + transcript so users feel the edit/clip magic before recording anything (Loom/Descript playbook).
5. **Post-stop "next best action"** screen instead of a dead redirect: "Transcribing… meanwhile: name it / invite editor / schedule next week."
6. Use the signup `useCase`/`teamSize` fields (already on the User model, `backend/src/models/User.ts:90-95`) to tailor default templates.

### C. Growth loops (the cheapest enterprise trick in the book)
7. **Guest → user conversion**: branded join page + post-session "claim your recording" CTA — every episode recruits. (Zoom/Calendly playbook.)
8. "Made with Cue" watermark on free-tier clips = clip-native distribution loop. ✅ partly (2026-12-10, gap-growth-loops; Loom "Made with Loom"): a 2 s end card on Free video exports, a footer badge on registration/watch/replay pages and the embed, a line in podcast episode notes, all linking to `/made-with-cue?ref=`; paid plans can turn it off. Clip renders do not carry it yet. Referrals page and first-touch attribution built the same day.
9. Lifecycle emails: recording ready, weekly digest, win-back. (Nodemailer infra already exists on the backend.)

### D. IA & efficiency
10. Nav: hide/demote mock pages (Analytics, Hosting — both have **zero data fetches**) until real; add Schedule to `DashboardShell` nav (known gap).
11. **Cmd+K command palette** + global search (Linear/Notion table stakes).
12. **Recurring sessions**; templates that configure the *room* (brand, layout), not just a name.
13. Studio keyboard shortcuts + `?` cheatsheet overlay.

### E. Enterprise table stakes (what closes the $299/mo tier)
14. Teams: roles (Owner/Editor/Viewer), shared workspaces. (Spec'd `docs/COMPLETE_PRODUCT_REQUIREMENTS.md` §6 — not started.)
15. Usage & billing meters in Settings (storage, minutes) + upgrade prompts at limits (usage-based upsell).
16. SSO/SAML + SCIM; audit log; session/device management.
17. Self-serve data export (GDPR); API keys + webhooks (spec §12).
18. Status page + in-app incident banner.

### F. Quality systems (invisible until missing)
19. **Product analytics instrumentation — there is currently none.** No events, no funnel visibility. (PostHog fits the stack.) You can't improve a funnel you can't see.
20. Accessibility pass: modal focus traps, icon-button aria-labels, `prefers-reduced-motion` (Framer Motion is everywhere), contrast audit.
21. Performance: lazy-load MediaPipe/TF (multi-MB), exclude `app/preview/*` from prod bundles, route-level budgets.
22. i18n decision: `next-intl` is installed and **0% used** — wire it or remove it.
23. Standardize optimistic UI + skeletons; error states with retry + support code.

---

## Prioritized synthesis

| P | Item | Why | Size |
|---|---|---|---|
| **P0-1** ✅ | ~~Kill fake data: truthful new-user Overview (activation checklist) + "Preview / coming soon" labels on Grow, Analytics, Hosting~~ **Shipped `14b19b411`, verified by ux-audit 2026-07-12.** Real Overview (name, sessions, studios, skeleton, activation checklist); demo confined to `/preview/dashboard`; Grow PreviewBanner; Hosting + Subscription dead CTAs → honest pills + real links; `#` links removed | Trust breaks in minute one for every user; cheapest high-impact fix | S–M |
| **P0-1b** | Settings honesty, remaining piece: Studio/Notifications toggles live only in `useState` — every change silently lost on navigation while presenting as saved (`settings/page.tsx:21`, `NotificationsTab.tsx:32`). Persist to API or label as not yet functional | Same trust class as P0-1 — a control that lies | M |
| **P0-2** ✅ | ~~Recording safety UX~~ **Shipped `7f3ddb6d0`** (code-verified; runtime exercise pending P0-3): crash marker written on start / cleared only after all uploads land; interrupted-recording banner on return (honest: acknowledgment, not recovery — chunked survival still LAUNCH_READINESS §4.4); post-stop "Saving your recording — N%" pill with live progress + "keep tab open" + saved confirmation, app-wide via RecordingProvider. `beforeunload` + `waitForUploads` already existed (audit over-counted). | Data loss is the one unforgivable sin in this category | M |
| **P1-x** | Cross-participant upload visibility: host sees each *guest's* upload health (needs socket relay of orchestrator stats) — the remaining Riverside-parity piece of P0-2 | Host confidence during multi-guest sessions | M |
| **P0-4** | One-product polish after the 2026-11-25 merges: studio rail grouping (U1), session page density (U2), Library views (U3), shared load-failed / not-set-up components (U4, U5). Low-risk consistency fixes shipped in the same pass | ~30 features built in parallel read as 30 products | M |
| **P0-3** | Run the app end-to-end (`/local-boot` → `/verify-recording-flow`) — still never done since restructure | Everything above assumes it works | M |
| **P1-1** | Activation: checklist + demo studio + post-stop next-action screen (post-stop recap built 2026-12-06: `/dashboard/recap/<id>`, guest thank-you; checklist and demo studio still open) | Converts signups into habits | M |
| **P1-2** | Guest→user loop: branded join page CTA + "claim your recording" + .ics invites (2026-12-10: the guest end screen signs them up with name and invited address pre-filled, credited to the host; "claim your recording" still open) | Free growth engine | S–M |
| **P1-3** | Lifecycle emails (recording ready, digest) | Retention | S |
| **P1-4** | Recurring sessions (built 2026-12-06: weekly / every 2 weeks / monthly, rolling 4 dates, this one / this and following, RRULE invites; registration per date) | Weekly shows are the core persona | M |
| **P1-5** | Cmd+K palette; nav cleanup (hide mock pages, add Schedule); studio shortcuts | Daily-driver feel | S–M |
| **P1-6** | Product analytics instrumentation (activation funnel events) | Can't steer blind | S |
| **P2-1** | Teams/roles → usage meters → SSO + audit log → API/webhooks | The enterprise ladder, in revenue order | L each |
| **P2-2** | A11y pass, perf budgets (lazy MediaPipe, drop preview/* from prod), i18n decision | Compounding quality | M |
| **P2-3** | `next/dynamic`-import `DemoOverview` in the Overview dispatcher — the showcase (+MediaTiles) currently ships in every /dashboard visitor's bundle (honesty intact; perf only) | Bundle hygiene | S |

**Recommended first bite: P0-1** — contained, fast, and flips the mock UI from liability to asset.

---

*Maintained alongside `STATE.md`. **To re-run this audit anytime, invoke `/ux-audit`** — it dispatches the `ux-auditor` agent (two-persona audit with proven detection methods: zero-fetch mock pages, hardcoded data consts, dead affordances, missing safety/growth/instrumentation surfaces) and updates this doc with what's fixed, still open, or new. When an item ships, mark it ✅ here (keep it — it's the progress record) and log it in `SESSION_LOG.md`.*
