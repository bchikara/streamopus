# Project ↔ Session Flow Redesign

> ## Studios LIST view (`/projects`) — design notes from 2026-06-11 screenshot review
> The grid view of all studios has these weaknesses to fix in the design pass (research wc3vf303h covers card/scannability guidance that applies here):
> - **Empty identical thumbnails** — all 8 cards show the same gray camera-icon placeholder; nothing to scan by. Need visual differentiation (generated cover from first frame/waveform, color/initial fallback, or a denser list).
> - **Cards too large** — 4-across but huge; ~70% of each card is an empty thumbnail showing nothing. Wasted vertical space; consider smaller cards or a denser default list view.
> - **Redundant metadata** — "0 Recordings • 0 Edits" repeated on every empty card is noise. Empty vs content studios look identical; differentiate (hide zero-counts, or show a clear "Empty" affordance / quick "Record" CTA on empties).
> - **Date badge placement** — monospace black pill floats mid-card competing with the title; integrate into the meta row.
> - **FIXED 2026-06-11:** "Invalid Date" on older studios (card used `new Date(session.startTime)` where startTime is time-only "16:00"); now `safeShortDate(createdAt)`.
> Open question for the redesign: list view should arguably be the DEFAULT for a content library (denser, scannable) with grid as opt-in — validate against research.

> Status: **DESIGN / PROPOSAL** — no code in this doc is built yet. Decisions still open are marked 🔶.
> Author context: follows the creation-friction work already shipped on `redesign-foundation`
> (record-now path, progressive session modal, `createProject` decoupling, templates, transcript auto-naming).
> **§3 is backed by a multi-source web research pass (2026-06-10), adversarially verified where noted.**

---

## 1. The question that started this

> "Do we even need two separate things — Project and Session? I'm fine if it has session… but why two?"

**Evidence-backed answer: yes — keep both. Every serious competitor uses two OR MORE tiers; none merge them.** Your two-entity model is actually *simpler* than the leaders, not more complex. The problems to fix are vocabulary and the create-order, not the entity count.

---

## 2. Why two entities is correct (the data argument)

The two entities hold fundamentally different *kinds* of data — not redundancy.

| | **Project** | **Session** |
|---|---|---|
| Nature | A thing you **own** (noun) | A thing that **happens** (event) |
| Lifespan | Permanent — your library | Transient — start + end |
| Holds | `recordings[]`, `edits[]`, `exports[]` | `participants[]`, `activeStreams[]`, `status`, `participantEvents[]` (sync timing), `recordingActive`, `script`, `settings` |
| Count | 1 | many per project |

Collapsing them breaks real things: *all-on-Project* → a project can only be recorded once (no re-takes / multi-episode) and the durable row gets polluted with live socket/stream state that's garbage after the room closes; *all-on-Session* → edits/exports have no stable home and "my podcast" stops being a thing.

### Current relation (verified in code, 2026-06-10)
```
Project  (durable library)
   │ 1:N   Session.projectId is the real link; Project.sessionId is legacy/optional
   ▼
Session  (recording event / live room)   status: scheduled → waiting → active → ended → cancelled
   │ produces
   ▼
Recording   .projectId (required) + .sessionId (which room produced it)
```

---

## 3. 🔬 What the leading tools actually do (researched + verified)

Multi-source pass over Riverside, Descript, Zencastr, Restream, StreamYard, SquadCast. ✅ = adversarially verified (≥2/3); 📄 = direct quote from a **primary** source (vendor docs/support), not independently vote-verified.

| Tool | Durable container(s) | Recording / event unit | Nesting |
|---|---|---|---|
| **Riverside** ✅ | **Studio** › **Project** (+ "Production" on Business) | a *recording* (one per start/stop of a *recording session*); "track" per participant | **3 tiers** |
| **Zencastr** ✅ | **Show** (top-level workspace) | **Session** → **Episode** → **Clips** (separate UI tabs) | **4 user-facing concepts** |
| **Descript** 📄 | **Project** (a "binder") | **Composition** (the "pages" — where you edit) | 2 tiers, 1:N |
| **Restream** 📄 | Workspace | **Event** (scheduled, day/time-bound) / Stream / Channel | layered, event = transient |
| **SquadCast** 📄 | (under Descript now) | **Session** (low-friction "click to join") | session-centric |

**Key verified quotes:**
- Riverside ✅ 3-0: *"A project stores all the content and assets you create from a recording in one place, like a folder. It adds structure to your studio so you can easily organize your work by episode, topic, webinar session, live stream, or guest."*
- Riverside ✅ 3-0: *"The project's dashboard contains all the recordings that are created each time you start and stop a recording session."*
- Riverside ✅ 2-1 (implicit creation): *"a project stores all of the content from a recording session (or multiple recording sessions between the same participants within a three-hour period) in one place, similar to a folder"* → **no per-recording form; recordings appear by hitting record.**
- Zencastr ✅ 3-0: Show = *"the workspace for your creative projects… All your sessions, episodes, and clips are tied to your show."* UI has *"tabs for Show, Sessions, Episodes, and Clips."*
- Descript 📄: Project = a binder, Compositions = pages (1:N); creating a project auto-creates the first composition (implicit).

### Three findings that CORRECTED my first design pass
1. **Don't hide the container behind a single recording.** Riverside (3 tiers) and Zencastr (4 concepts) prove mature creators *expect* a multi-tier library. Your Project+Session is **less** nesting than the leaders — keep both and surface them, don't flatten.
2. **Naming evidence favors "Show" / "Studio" — NOT "Space."** "Space" was my guess with zero evidence. **Zencastr's "Show"** is the proven label for a series container; **Riverside's "Project" (under a "Studio")** is proven for the per-content container.
3. **Implicit creation is the norm** (Riverside, Descript) — validates the record-now path we already shipped.

Sources: Riverside support 5734412867485 + docs.riverside.fm/object-reference/project; Zencastr support 9426298 + 9426899; Descript help 13535123897485; Restream support 4364026 + 6673806; SquadCast.fm. (Research run hit a token limit mid-verify; 5 claims confirmed 2–3 votes, the rest are primary-source quotes pending re-verify.)

---

## 4. The three real problems (unchanged by research — research confirmed them)

1. **"Session" leaks to solo users** who just want "a recording."
2. **The create-order is inverted** — Session authored first, Project falls out. (Half-fixed: `createProject` now exists.)
3. **Plan vs Record look like two features** when `status: scheduled→active→ended` says they're one object over time.

---

## 5. 🔶 Naming decision — REVISED per evidence

Drop "Space." The evidence-backed options:

| Option | Container | Recording event | Backing |
|---|---|---|---|
| **A. Keep Project, hide Session** | **Project** | "Recording" (solo) / "Live room" (guests) | Riverside uses "Project"; lowest churn |
| **B. Show + Episode/Recording** | **Show** | **Episode** (series) / **Recording** | Zencastr-proven; best for podcasters |
| **C. Studio + Project (Riverside model)** | **Studio** › **Project** | recording | Full Riverside mirror; adds a tier you don't have |

**Recommendation (revised): A now, B as an option for podcast-heavy users.**
- Ship **A**: keep **"Project"** (evidence-backed via Riverside), hide the word **"Session"** → show **"Recording"** or **"Live room."** Lowest risk, proven label.
- If usage skews to series/podcasts, layer **B's "Show/Episode"** vocabulary — Zencastr proves it. This is a copy change, **no schema migration** (DB stays Project/Session).
- **Do NOT** adopt "Space" (no evidence) or add a third "Studio" tier (C) unless you want to mirror Riverside exactly — it's more nesting than you need today.

---

## 6. Flow design — one-shot AND series (research: same flow works)

Riverside handles both with **one** flow: a Project holds "multiple recording sessions between the same participants within a three-hour window" *and* organizes "by episode." Same mechanism, no separate series mode. Mirror that:

### Principle: **Project-first, session-lazy** (validated by Riverside/Descript implicit creation)
You land in / create a **Project**; a **Session** is born lazily when you actually start recording or invite a guest. One-shot = a project with one session; series = a project that accumulated several. No "series mode."

### Project page = the spine (Zencastr "Sessions/Episodes" tabs, Riverside "project dashboard")
```
"My Podcast"  (Project)
  ┌─────────────────────────────────────────────┐
  │  ▶ Record    📅 Schedule    ⬆ Upload          │
  ├─────────────────────────────────────────────┤
  │  ● Live room — Jun 10, 2 guests        [Start]│  scheduled session
  │  ✓ Recording — Jun 3  └ 2 recordings · 1 edit │  ended session
  │  ✓ Recording — May 27 └ 1 recording           │
  └─────────────────────────────────────────────┘
```
- **One-shot:** one session row; auto-expand so it reads as "the recording" (session-ness invisible).
- **Series:** rows accumulate naturally — exactly Riverside's "organize by episode."

### Unified lifecycle (Plan and Record = one object)
`[Schedule]` → `status=scheduled` → card shows `[Start]` → routes to studio → `waiting→active→ended` → recordings attach. The `status` field already exists; UI just needs to honor it. (Restream's "Event" model = same idea: one scheduled, time-bound thing that goes live.)

---

## 7. Concrete code touchpoints (for when we build)

### A. Hide "Session", project-first record *(smallest, highest clarity)*
- `frontend/components/CreateSessionModal.tsx` — copy: "Session name" → "Recording name"; remove user-facing "session" strings.
- `frontend/app/dashboard/projects/new/page.tsx` & `[id]/page.tsx` — "Record now" ensures a Project exists first (call `createProject` when none), then session under it.
- Audit: `grep -rin "session" frontend/app frontend/components | grep -iv "sessionId\|useSession\|SessionContext\|SessionProvider"`.

### B. Unified plan→record lifecycle
- Project page session list + `app/dashboard/schedule/page.tsx` — add **[Start]** on `status==='scheduled'` → `/studio/setup/{id}`.
- Confirm studio sets `waiting→active` on entry (`app/studio/setup/[sessionId]/page.tsx` + studio context).

### C. Sessions-as-spine in the project page
- `frontend/app/dashboard/projects/[id]/page.tsx` — group recordings **by session**.
- `backend/src/graphql/typeDefs/project.ts` + `projectResolvers.ts` — add `sessions: [Session!]` field on `Project`, resolved by `Session.find({ projectId })`, each with its recordings.
- One-shot UX: if `sessions.length <= 1`, auto-expand/flatten (no session chrome).

### D. (Optional) Show/Episode vocabulary for series users
- Pure UI copy change (DB stays Project/Session). Reversible. Only if usage skews podcast/series.

---

## 8. Already shipped (context, not in scope)
`createProject` standalone · record-now path · progressive session modal · templates + duplicate-last + empty project · transcript auto-naming (`project-renamed` socket) · toast retheme to `cue-*` lime · bug fix: `createProject.project.id` linking path.

---

## 9. Recommended build order
1. **A** — hide "session", project-first record. (Biggest clarity, smallest change.)
2. **C** — sessions-as-spine in the project page. (Makes one-shot + series both native — Riverside/Zencastr-proven.)
3. **B** — [Start] on scheduled sessions. (Closes plan↔record loop.)
4. **D** — Show/Episode vocabulary, only if usage is podcast-heavy.

**Open decisions:** §5 final naming (recommend: keep "Project", hide "Session"; consider "Show/Episode" later) · whether to build A–D now or in sequence.
