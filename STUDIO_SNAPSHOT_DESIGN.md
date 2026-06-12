# Studio Snapshots (Recording Thumbnails) — Design Spec

> **Status:** DESIGN / PROPOSAL — no code yet. For review before building.
> **Goal:** Show a real video snapshot on studio list/grid cards (and per-recording in the detail view) instead of the generated letter cover, with every edge case handled gracefully.

---

## Decisions (confirmed)
- **Studio card cover** = the **most recent recording's** video snapshot.
- **Audio-only** recordings → fall back to the existing **generated letter cover** (no waveform image for now).
- **Scope** = generate going forward (new uploads/recordings); existing recordings keep generated covers (optional backfill later).

---

## Current state (verified in code)
- `thumbnail?: string` fields ALREADY exist on `Project`, `Recording` (and embedded `ITrack`) in `backend/src/models/Project.ts`. **Nothing populates them today** — no ffmpeg poster-frame step anywhere.
- Frontend studio cards ALREADY render `project.thumbnail` when present, else the generated `studioCover()` (`frontend/app/dashboard/projects/page.tsx`). So the ONLY missing piece is generating + storing a servable thumbnail URL.
- ⚠️ Cards use `<img src={project.thumbnail}>` directly → `thumbnail` MUST be a **servable URL** (public R2 URL), NOT a raw s3Key. (Same lesson as the playback fix.)

---

## What gets built

### 1. Snapshot generation (backend)
New service method `AudioExtractionService` (or a small `ThumbnailService`):
`generatePosterFrame(localVideoPath) → localJpgPath` via ffmpeg:
`ffmpeg -ss 00:00:01 -i <video> -frames:v 1 -vf scale=640:-1 -q:v 3 <out>.jpg`
(seek ~1s in; if video < 1s, seek 0; cap width 640 for a light cover).

### 2. Wire into the pipeline (where video lands)
Both paths already download/handle the video locally:
- **Audio-extraction worker** (`backend/src/queues/audioExtractionQueue.ts`) — runs for every uploaded/recorded **video**, already has `localVideoPath`. After (or alongside) audio extraction:
  1. generate poster frame,
  2. `R2FileManager.uploadToR2(jpg, 'image')` → `{ key, url }`,
  3. set `recording.thumbnail = url` (the **public URL**, servable),
  4. set the video track's thumbnail too (optional).
  - Runs in the SAME try; failure is **best-effort** (logged, never fails the job) — falls back to generated cover.
  - The no-audio branch (muted video) must STILL generate the snapshot (video frames exist regardless of audio).
- **Audio-only uploads** → no poster frame → leave `recording.thumbnail` empty → frontend uses generated cover. No new work.

### 3. Roll the snapshot up to the Studio (Project)
The card cover = most-recent recording's snapshot. Two options:
- **(A) Denormalize:** when a recording's thumbnail is set, also set `project.thumbnail = recording.thumbnail` (since "most recent" recording is the one just processed). Simple, fast reads. Recompute on delete (see edge cases).
- **(B) Resolve at query time:** `Project.thumbnail` GraphQL resolver returns the newest recording's thumbnail. No denormalization, always correct, slightly more query work.
- **Recommendation: (B)** — a `Project.thumbnail` field resolver that looks up the latest recording with a thumbnail. Avoids stale-pointer bugs entirely (handles delete for free).

### 4. Servable URL
`R2FileManager.uploadToR2` already returns a `publicUrl()` (`https://<bucket>.r2.cloudflarestorage.com/<key>`). Store THAT as `thumbnail`. If the bucket isn't public-readable, route through a stream/presign endpoint instead (decision: confirm R2 public access for images, else add `/api/stream/thumbnail/<recordingId>`).

---

## Edge cases — all handled
| Case | Behavior |
|---|---|
| Uploaded video | poster frame → R2 → recording.thumbnail; studio shows it |
| Recorded session (video) | same poster-frame path |
| Muted video | snapshot still generated (video frames exist); audio-skip branch must run it |
| Audio-only | no snapshot → generated letter cover (existing) |
| Multiple recordings | studio cover = newest recording w/ thumbnail (resolver option B) |
| Nothing yet (empty studio) | generated cover (existing) |
| Snapshot generation fails | logged, recording.thumbnail stays empty → generated cover; job never fails |
| R2 upload of jpg fails | same graceful fallback |
| Recording deleted | resolver (B) recomputes from remaining recordings automatically; no stale pointer |
| Very short video (<1s) | seek 0 instead of 1s |
| thumbnail is s3Key not URL | store the public URL; img src works |
| Existing (pre-feature) recordings | no thumbnail → generated cover; optional backfill script later |

---

## Files to touch (when approved)
- `backend/src/services/audioExtractionService.ts` — add `generatePosterFrame()`.
- `backend/src/queues/audioExtractionQueue.ts` — generate + upload snapshot, set `recording.thumbnail`, in both the normal and no-audio (muted) branches; best-effort.
- `backend/src/graphql/resolvers/projectResolvers.ts` — `thumbnail` field resolver returning newest recording's thumbnail (option B).
- `backend/src/graphql/typeDefs/project.ts` — ensure `Recording.thumbnail` exposed (Project.thumbnail already is).
- Frontend: **no change needed** — cards already render `project.thumbnail`; detail rows could additionally show `recording.thumbnail` (small enhancement).
- (optional) backfill script for existing videos.

## Open confirmations
- Is the R2 bucket public-read for image keys? If not, snapshots need a stream/presign endpoint (small addition).
- Detail-page recording rows: also show each recording's own snapshot? (currently a generic video glyph) — recommend yes, trivial once thumbnails exist.
