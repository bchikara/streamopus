# User Journey — StreamOpus

The intended end-to-end flow, as the single source of truth. Screens are built against this; the journey-audit checks the live app against it. Update this doc when the intended flow changes — not the code silently.

Design language: the locked **cue/lime** system (see `docs/DESIGN_SYSTEM.md` when it exists, and the artifact). Every screen inherits from it.

**Activation "aha":** first recording → first AI clip. Everything before it is overhead; everything after is habit.

---

## The spine (5 stages)

Each stage lists its screens (canonical routes), its single goal, entry/exit, and the states every data surface must handle (empty / loading / error / full).

### Stage 1 — Discover · *understand + want in*
- **Screens:** `/` (landing), `/pricing`, marketing (`/about`, `/contact`).
- **Goal:** convey "record once → distributed everywhere" in ~5s; drive to sign up.
- **Entry:** external / ad / referral. **Exit:** → `/signup`.
- **Notes:** landing sells the outcome (clips, reach), not a feature list.

### Stage 2 — Activate · *account → ready to create*
- **Screens:** `/signup` → `/verify-email` → first-run (name first Studio).
- **Goal:** fewest steps from signup to "you can record." No SaaS setup wall.
- **Entry:** from Discover. **Exit:** → `/dashboard/projects` with a clear Record CTA.
- **Canonical auth route:** `/signin` (see fixes — `/login` must redirect here).

### Stage 3 — Create · *record / upload content*
- **Screens:** `/dashboard/projects` (home) → `/dashboard/projects/new` → `/studio/[sessionId]/lobby` → `/studio/[sessionId]` (live room); or Upload.
- **Goal:** first recording feels effortless and pristine (the aha).
- **Entry:** dashboard Record CTA / scheduled session (one date or a repeating series from `/dashboard/schedule`) / join link (`/join/[token]`, or a series link that opens the current date). **Exit:** host: End -> `/dashboard/recap/[sessionId]` (uploads safe, clips coming, stream stats, then Make clips / Edit / Publish / Schedule the next one); guests: the thank-you screen with what happens next.
- **States:** empty studio = "record your first" CTA, not a blank grid.

### Stage 4 — Repurpose · *turn it into posts* — ⚠ MOSTLY MOCK UI TODAY
- **Screens:** `/dashboard/projects/[id]` (clips) → `/editor/[id]` → `/dashboard/grow` (Clipper / Publisher / Engager).
- **Goal:** recording → scored clips → drafted posts → scheduled. This is the product.
- **Entry:** from a finished recording. **Exit:** → scheduled/published content.
- **Reality:** the AI engine behind this is not built (see `.claude/agents/clip-engine-architect.md`). Design the screens; build the engine.

### Stage 5 — Return · *come back & grow*
- **Screens:** `/dashboard/publish?tab=results` (post results across platforms; `/dashboard/analytics` and the old `/dashboard/library?tab=results` redirect here), the Results tab on each session (per-recording rollup), `/dashboard/schedule`, `/dashboard/grow` (autopilot, still a redirect).
- **Goal:** show results (reach, followers) so the loop restarts. Retention = the business.
- **Entry:** notification / habit. **Exit:** → back into Create (loop closes).

---

## Known flow problems (verified by journey-auditor, 2026-07-11)

Fix the four ★ items first — they unblock the whole spine end-to-end.

| Problem | Sev | Stage | Fix |
|---|---|---|---|
| ★ Dashboard home Record CTA is a dead `href="#"` (`Overview.tsx:66,69,99,317`) | Blocker | 2→3 | Point Record → `/dashboard/projects/new`; Schedule → `/dashboard/schedule`; kill all four `href="#"`. |
| ★ "Edit" pushes to bare `/editor` which 404s (`projects/new/page.tsx:95`) | Blocker | 4 | Remove Edit from create screen (nothing to edit yet) or route to a picker. |
| ★ Dual login: `middleware.ts:19` + 5 sites → `/login`, spec says `/signin` | High | 2 | `/login` → `redirect('/signin')`; `middleware.ts:19` → `/signin`; repoint TopBar:151,155, join:54, lobby:282, studio:71, verify:34. |
| ★ `/verify-email` has no exit to app (only `/contact`, `/`) | High | 2 | On verify success `router.push('/dashboard/projects')` + visible Continue CTA. |
| `/dashboard/grow` mock-only, no empty/loading/error (`grow/page.tsx:21`) | High | 4 | Add non-full states now; wire to clip engine when built. |
| `/about-us` orphan duplicate of `/about` (0 inbound links) | Med | 1 | Delete or `redirect('/about')`. |
| Footer `/careers` link 404s (no route) | Med | 1 | Add route or remove link. |
| Two sidebars: `Sidebar.tsx` dead (0 importers); live `DashboardShell.tsx` omits Schedule | Med | 5 | Delete dead `Sidebar.tsx`; add `/dashboard/schedule` to `DashboardShell` nav. |
| 12 `preview/*` + `/style` + `/studio/canvas-poc` shippable in prod | Med | — | Route-guard/404 in prod or move out of `app/`. |
| 7 flat `/dashboard/*`, no activation ordering; `#demo` dead anchor | Low | — | Order nav toward the create loop; fix/remove `#demo`. |

**Verified working:** Stage 3 create chain (`projects/new` → lobby → room → detail), `/dashboard/projects` full state coverage (empty/loading/error), `[id]` loading/not-found. Stage 3 is the healthy part.

---

## How to use this doc
- **Author/change the journey:** `/journey-map` skill — updates this spec (stages, screens, states, transitions).
- **Verify the app matches:** `journey-auditor` agent — walks the real routes/middleware/links and reports dead ends, orphans, duplicate entries, missing states, and drift from this spec.
