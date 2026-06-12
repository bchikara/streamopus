# Studios List Page — Redesign Spec

> **Status:** SPEC / TODO — not built yet. Companion to `PROJECT_SESSION_FLOW_REDESIGN.md` (which covers the new-studio create screen and the studio detail page).
> **Target file:** `frontend/app/dashboard/projects/page.tsx` (route `/dashboard/projects`, titled "Studios")
> **Goal:** the list reads "boring" — fix it with the evidence we have (NN/g, primary). Make it scannable, give each studio identity, kill empty-state noise, establish hierarchy.

---

## The problem (from the 2026-06-11 screenshot)
8 studios shown as a 4-across grid of large cards. Every card is a near-identical dark rectangle with an empty gray camera-icon thumbnail and a repeated "0 Recordings • 0 Edits". Nothing to scan by, no per-item identity, ~70% of each card is empty space.

## Why it's boring (evidence)
- **NN/g (primary, verbatim):** *"A standard vertical list view is more scannable than cards because the positioning of individual elements is fixed… Cards work best for HETEROGENEOUS items… for homogenous items, use a vertical list."* Studios are homogeneous → a big card-grid is the wrong default pattern.
- **NN/g visual hierarchy:** *"Make the most important element biggest. Use no more than 3 sizes. Limit big elements to ≤2."* Today every card is equal weight → no focus.
- **NN/g empty states (3 guidelines):** communicate status + say what populates the space + **a direct CTA**. "0 Recordings • 0 Edits" is status-only → barren.

---

## What needs to change

### 1. Make the LIST view the default (not grid)
- **Current:** `viewMode` defaults to grid (per `ProjectContext`); grid card is `h-44` thumbnail + info block.
- **Change:** default `viewMode` to `'list'`. Keep the grid as opt-in via the existing toggle (already built, lines ~96–111).
- **Why:** NN/g — lists are more scannable for same-type items. Grid stays for users who want visual browsing once real cover art exists.
- **Where:** `frontend/contexts/ProjectContext.tsx` (default `viewMode`), and `page.tsx` list branch (lines ~179–216).

### 2. Give each studio a generated cover (identity)
- **Current:** thumbnail-less studios all show the same `<Video size={40} className="text-white/10">` gray placeholder.
- **Change:** add a `studioCover(name, id)` helper → deterministic gradient (hash the id into a hue pair) + the studio's first initial in display font. Use it wherever `project.thumbnail` is absent, in BOTH list rows and grid cards.
- **Why:** differentiation drives scannability; identical placeholders are the #1 "boring" cause. (Notion/Linear/Spotify pattern for cover-less items.)
- **Note:** real cover art should come later from the first recording's frame/waveform; generated cover is the fallback.

### 3. Kill the empty "0 Recordings • 0 Edits" noise; differentiate empty vs content
- **Current:** every card shows `{recordingCount} Recording(s) • {editCount} Edit(s)` even when both are 0 (lines ~168–170 grid, ~202–204 list).
- **Change:**
  - When counts > 0: show them (`3 recordings · 1 edit`).
  - When both 0 (empty studio): show a quiet **"Empty"** label + on hover a subtle **Record** CTA (routes to record-now for that studio), instead of "0 Recordings • 0 Edits".
- **Why:** NN/g empty-state — give a pathway, not a status-only dead end.

### 4. Fix visual hierarchy (≤2 big elements)
- **Change:** studio **name** is the prominent element per row; cover is medium; metadata (counts, date) is small/muted. One date only, in the meta row.
- **Current bug-ish:** grid card floats a monospace date pill bottom-right (line ~160) competing with the title — remove the floating pill in list view; integrate date into the meta row. (Grid can keep an overlay date but smaller/quieter.)

### 5. List-row anatomy (the new default)
```
┌────────────────────────────────────────────────────────────────┐
│ [cover]  Studio name                         3 recordings · 1 edit │
│  56px    Jun 11 · last viewed 2d ago                      ⋯  ▶    │
└────────────────────────────────────────────────────────────────┘
```
- cover (generated or real), title (prominent), meta row (date + counts, muted), trailing: context menu (⋯) + a primary affordance (open / record-if-empty).
- denser than current `p-4` list row; ~64px tall, hover lifts border (existing `Card interactive`).

### 6. Empty-library state (zero studios)
- Already exists (lines ~218–232) and is decent. Keep, but ensure copy matches Studio vocabulary (done) and the CTA is the Record-hero path, consistent with the create screen.

---

## Out of scope / follow-ups
- Real cover art from first recording frame/waveform (needs a thumbnail-generation pipeline — separate task).
- Sort/filter chrome beyond the existing Select (existing sort is fine).
- Dedicated competitor-layout research (Riverside/YouTube Studio/Vimeo library views) was queued but NOT run; the NN/g evidence above is sufficient to build. Run it only if we want competitor precedent for cover/density specifics.

## Evidence provenance
Short supplementary search (2026-06-12) on library/cover layout returned mostly marketing/comparison blogs — no strong competitor-library-layout specs. One useful, on-point finding: thumbnails should be *"powerful magnets… single clear focal point, one or two key elements"* not flat placeholders ([usevisuals YouTube thumbnail best practices](https://usevisuals.com/blog/youtube-thumbnail-design-best-practices)) — reinforces spec item #2 (distinct generated covers kill the identical-grid boredom). Core evidence remains the NN/g findings below.

NN/g claims synthesized 2026-06-12 from research run `wf_235adf9a-818` (verify phase interrupted; read from verified-claim transcripts — primary sources, verbatim quotes, high confidence). Full findings in `PROJECT_SESSION_FLOW_REDESIGN.md` → "Studio DETAIL + LIST redesign — research findings".

## Build order
1. Default to list view + redesign list row (anatomy above) — biggest "boring" fix.
2. `studioCover()` generated covers (list + grid).
3. Empty-vs-content metadata + hover Record CTA.
4. Grid card polish (smaller, quieter date, generated cover) — secondary, since list becomes default.
