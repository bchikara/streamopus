# App states audit: loading, empty, error, offline, signed out

Date: 2026-11-21. Scope: every data-driven screen, panel, sheet and dialog in `frontend/app/**` and `frontend/components/**` (egress and export-layer excluded).

How it was reproduced: a Playwright script (scratchpad `capture.cjs`) opened each screen as the test host and forced four modes by intercepting the API with `page.route` (the shared dev servers were never stopped):
- slow: every API reply delayed 4.5 s
- empty: list endpoints answered with empty lists (the equivalent of a fresh account)
- server500: every non-auth API call answered 500
- network: every request to the API origin aborted (server unreachable)

Sign-in ending was checked by reading `lib/auth/session.ts` (already fixed in f142a0bbb: a refused refresh signs out at once and goes to `/signin` with "Your session has expired").

Before and after screenshots: `states/before/<screen>-<mode>.png` and `states/after/<screen>-<mode>.png` in the session scratchpad.

## Root causes (shared by many screens)

1. **No shared pattern.** Every screen hand-rolled loading, empty and error, so the same failure looked different everywhere. There was no shared loading, empty or error component, no timeout on any REST call, no retry without reload, and no app-wide "can't reach the server" signal.
2. **The API client could not tell "no answer" from "server fault".** `lib/api.ts` parsed JSON before checking the status. A network failure and a 5xx with an HTML body both came back as `{success:false}` with no status, so screens could not say which it was.
3. **Several hooks never left loading on failure.** Home's `useShows` kept `shows = null`, so the grey box pulsed forever. This is the owner's "big blank grey panel".
4. **Failures collapsed into "empty".** Many helpers turn a failure into `null` or `[]`. Screens then showed "No setups yet", "All done", "Nothing booked yet", and in two places "doesn't exist any more".
5. **Server faults blamed the person.** The join link, the studio ("You are not on this session yet"), email verification ("This link did not work") and the scene editor ("This setup doesn't exist any more") showed these for a 5xx or a network failure.
6. **A server fault on the profile read as signed out.** `UserProfileContext` set `user = null` on any failure, and the studio page then sent the host to sign in.
7. **One failed refresh replaced a loaded page.** In Library, a session, Setups and the transcript, `failed` was never cleared. A single failed 4 to 5 s poll put the red box over content that had loaded fine.

## Ranked problems (how bad it looks × how often a user meets it)

| # | Where | Before | Seen when |
|---|---|---|---|
| 1 | Home `CallSheetHome` / `home/data.ts` | Grey 420 px box pulsing forever on any failure; no message, no retry | Every API blip on the first screen after sign-in |
| 2 | Library `LibraryPage` | Red box "Your library didn't load. Reload the page to try again." plus "All sessions 0" | Any failure; also after one failed 5 s "preparing" poll |
| 3 | Setups `SetupsPage` | Red box "Your setups didn't load. Reload the page to try again."; 3 grey 300 px boxes while loading | Any failure; also after a failed refresh following duplicate or delete |
| 4 | Studio `app/studio/[sessionId]` | 5xx or network: "You are not on this session yet / Open the join link the host sent you". Profile failure: sent to sign-in. No timeout | Host or guest opening a session while the API has trouble |
| 5 | Join `app/join/[token]` | 5xx: "This link does not work … Ask the host to send you a new one." (network was already fixed) | Guests, the first screen they see |
| 6 | Session page `SessionPage` | Grey 420 px box; red "This session didn't load. Reload the page…"; one failed 4 s poll covers content | Any failure while a take is processing |
| 7 | Bookings `SchedulePage` | Failure shown as "Nothing booked yet" plus the empty card; "Loading…" text | Any failure |
| 8 | Scene editor `setups/[id]/scenes` | Full-screen grey wall; network or 5xx: "This setup doesn't exist any more." | Any failure |
| 9 | Editor `dashboard/edit/[id]` | Full-screen grey wall; could hang forever (no timeout) | Slow server |
| 10 | Settings usage `PlanSection` | Red "Your usage didn't load. Reload the page…"; grey 320 px box | Any failure |
| 11 | Transcript `SessionTranscript` | Red "The transcript didn't load. Reload the page…"; one failed 5 s poll wipes it | Any failure while transcribing |
| 12 | Review drawer `ReviewDrawer` | Failure shown as "All done. Every moment in this take has been reviewed." | Any failure |
| 13 | Go live sheet `GoLiveSheet` | Failure shown as "No setups yet" | Any failure |
| 14 | Studio `SetupPicker` | Failure shown as "Save your destinations once in Setups…" | Any failure |
| 15 | Invite sheet `InviteSheet` | Copy buttons disabled forever, no message; send error showed raw "Failed to fetch" | Any failure |
| 16 | Studio `InviteLinks` | Red text "Could not load your invite links. Close this and try again."; "Making your link…" forever if hung | Any failure |
| 17 | Email verify `verify/[token]` | Any failure, including network or 5xx: "This link did not work. Sign up again…" | Server down while someone verifies |
| 18 | Editor captions `CaptionsPanel` | "…Reload to try again."; never retried in the same page | Any failure |
| 19 | Editor sounds `SoundPanel` | "They will be tried again when you reopen the editor" (not true: never retried) | Any failure |
| 20 | Clip review `ClipReview` | "This moment could not be loaded. Close it and open it again."; grey box | Any failure |
| 21 | Move session `SessionActions` | Select stuck on "Loading shows…"; delete error "Reload and try again" | Any failure |
| 22 | Voiceover `VoiceoverMaker` | Empty disabled voice picker with no message | Voices endpoint down |
| 23 | Studio `HostView` slow hint | "If this does not clear, reload the page" | Slow LiveKit connect |
| 24 | `global-error` | "Reload the page" button | Root crash |

Smaller, silent but acceptable (no change; secondary information, nothing false is claimed): Home presence, in-flight uploads and suggested-clip counts; `FirstRun` setup check; `TakeChapters`, `TakeMarks`, `TakeEdits`; `GreenRoom` session name (falls back to "Your studio"); `VisualEffectsModal` backgrounds; `RecordOptions`; `useSessionInfo` and `useLiveStatus` polls; `TestStream`.

Already good before this work (kept): the editor's `EditorTranscript`, `CleanupView`, `VersionsPanel` and `ExportSheet` (in-place Try again); the join page's offline branch.

## Inventory per screen

Columns: loading / empty / 4xx-5xx / unreachable / signed out / partial / recovers without reload / copy (before → after).

- **Home** (`tape/home/CallSheetHome.tsx`, `data.ts`):
  - Loading: grey box → call-sheet skeleton.
  - Empty: FirstRun (kept).
  - Failure: grey box forever → "Couldn't load your takes and shows." with Try again.
  - Unreachable: banner plus a muted line; refills when Cue is back.
  - Signed out: session keeper.
  - Partial: shows, sessions, presence, uploads and clips load independently; a failed side load stays silent.
  - Recovers: now yes (Try again, reconnect, `cue:shows-changed`).
- **Library** (`tape/library/LibraryPage.tsx`, `data.ts useLibrary`):
  - Loading: grey box → row skeleton.
  - Empty: dashed card (kept) via `EmptyState`.
  - Failure: red box "Reload the page" → "Couldn't load your library." with Try again.
  - Partial or refresh failure: loaded list kept, plus a one-line "Couldn't refresh your library. This may be out of date. Try again".
  - "All sessions 0" count hidden until loaded. Recovers: yes.
- **Session page** (`SessionPage.tsx`, `useSessionDetail`):
  - Loading: session-shaped skeleton.
  - Missing: 404 now decided by status, not by matching the message text.
  - Failure: "Couldn't load this session." with Try again. A failed poll no longer hides the content.
- **Transcript** (`SessionTranscript.tsx`): lines skeleton; "Couldn't load the transcript." with Try again; the polled data is kept on a failed poll.
- **Setups** (`tape/setups/SetupsPage.tsx`): card skeleton; "Couldn't load your setups." with Try again; a refresh failure keeps the gallery plus a one-line note; refreshes on reconnect.
- **Scene editor** (`app/dashboard/setups/[id]/scenes/page.tsx`):
  - Loading: tool-shaped skeleton.
  - "Isn't here any more" only when the list loaded without it.
  - Failure: "Couldn't load this setup." with Try again and Back to setups.
  - Held once open: a reconnect never resets the editor.
- **Editor** (`app/dashboard/edit/[id]/page.tsx`): tool skeleton; times out at 20 s; "Couldn't load this edit." with Try again; missing reads "This edit isn't here any more."; never re-loaded under the person editing.
  - Captions panel: Try again, plus retry on reconnect.
  - Sounds panel: Try again, plus retry on reconnect.
  - Transcript, cleanup, versions, exports: already had Try again.
  - Overlay kit (`overlays/kit.ts`): caches a failed setups/brands load as an empty kit for the visit. Not changed: it is the export layer's area, noted for its owner.
- **Bookings** (`tape/schedule/SchedulePage.tsx`, `SessionContext`):
  - Loading: row skeleton (was "Loading…").
  - Failure: "Couldn't load your bookings." with Try again (was "Nothing booked yet").
  - Sessions now time out at 15 s and refresh when Cue is back.
- **Settings** (`tape/settings/PlanSection.tsx`): lines skeleton in a card; "Couldn't load your usage." with Try again. Profile sections now keep the known user through a server fault (`UserProfileContext`).
- **Review drawer, Go live, studio Setup picker, Invite sheet, studio Invite links, Move session, Clip review, Voiceover**: each now says "Couldn't load …" with Try again (or a plain line) instead of a false empty state, a stuck spinner, or "close and reopen".
- **Studio page** (`app/studio/[sessionId]/page.tsx`):
  - 403/404: "You are not on this session yet" (kept).
  - 401: sign-in.
  - 5xx, network, timeout or profile failure: "Can't open the studio right now", then "Couldn't load this session." with Try again, then "Your link is fine. Anything already recorded is kept."
  - Retries by itself when Cue is back. A live studio is never unmounted by a re-check.
- **Join** (`app/join/[token]/page.tsx`):
  - 5xx/429: "Cue is having trouble right now. Your link is fine. Try again in a moment."
  - Network: "Can't reach Cue right now" (kept).
  - The resolve request now times out at 15 s and retries on `online`.
  - An enter failure on the network no longer shows "Failed to fetch".
- **Verify email** (`app/verify/[token]/page.tsx`): network or 5xx gives "Can't verify right now. Your link is probably fine…" with Try again; only a 4xx says the link did not work.
- **Green room** (`components/studio/greenroom/GreenRoom.tsx`): unchanged. Its 403/404 and 401 states are right. A network or 5xx failure is silent (the name falls back). The grey `min-h-[320px]` box waits on the camera, not on fetch.

## Backend notes (frontend-only change; nothing blocks good states)

- `GET /api/library/:key` returns 404 with a message for a missing session. Good; the client now uses the status.
- `GET /api/setups` has no single-setup GET, so the scene editor downloads the whole list to open one setup. That works, but a `GET /api/setups/:id` would make "missing" vs "failed" exact and lighter.
- Most list endpoints answer `{ success, <name>: [...] }` without a `data` envelope, so each screen picks its own key (`getData(path, pick)`). This is consistent enough; not a blocker.

## The shared pattern (built in this pass)

References:
- **Linear and Notion offline:** one quiet indicator, cached content stays, and it syncs by itself when back.
- **Figma:** a non-blocking "Reconnecting".
- **Vercel and Stripe dashboards:** an inline error with retry where the table would be, and skeleton rows shaped like the list.
- **Notion and Linear empty views:** one line plus one action.

Rejected:
- A red panel per section.
- "Reload the page".
- Spinner-only list pages.
- Any blocking modal.

| Piece | File | What it does |
|---|---|---|
| Reachability | `frontend/lib/net/reachability.ts` | Watches API traffic (wraps `fetch` for the API origin). A request with no answer, or a 502/504, marks Cue down. Any answer marks it up. While down it probes `/health` with backoff (2 s doubling to 30 s), and at once on `online` or when the tab is shown. |
| Banner | `frontend/components/tape/states/ConnectionBanner.tsx` | "Can't reach Cue. Retrying…" pill with Retry now, then "Back online" for 2.5 s. Waits 1 s before showing. Mounted once in `RootProvider`. Hidden on the studio, join and render-only pages, which own their message. |
| Load errors | `frontend/lib/net/loadError.ts` | `LoadError` kinds: offline, server, timeout, missing, denied, signed-out. Also `getData(path, pick)` and `failureOf*`. |
| Data hook | `frontend/lib/net/useApiData.ts` | loading, error, retry, setData. Times out at 15 s. Keeps shown data when a refresh fails. Re-loads when Cue is back. Optional poll and window events. `refreshOnReconnect: false` for editable documents. |
| Skeletons | `frontend/components/tape/states/Skeleton.tsx` | Rows, Cards, Lines, Sheet (Home), Session, Tool (editors). They fade in after 150 ms and hold still with reduced motion. |
| Empty | `frontend/components/tape/states/EmptyState.tsx` | Title, one line, one action. |
| Failure | `frontend/components/tape/states/LoadFailed.tsx` | "Couldn't load {what}." plus a plain reason plus Try again. Muted (no red icon) when offline, since the banner says it. Never "reload", never blames the link or account. |
| Chooser | `frontend/components/tape/states/DataView.tsx` | Picks skeleton, failure, empty or content. Also has `StaleNote`, the one-line "Couldn't refresh … may be out of date". |

`lib/api.ts` now returns `status: 0` for a request with no answer, and the real status for a non-JSON error body.

## Verification

- `e2e/app-states.spec.ts`: 24 tests covering Home, Library, Setups, Bookings, Settings and the Editor. Each screen is checked for:
  - a slow load showing the shaped placeholder, then the content;
  - empty data showing the empty state;
  - a 500 showing the plain failure, with no "reload" copy, and Try again recovering without a page reload;
  - an API outage showing a single banner and no red alerts, then "Back online" with the screen refilled, without a reload.
  - Two more tests: a first load made during an outage fills in by itself, and a hung request ends in "It's taking longer than it should." with Try again.
