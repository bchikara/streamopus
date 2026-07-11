# Frontend — StreamOpus (Next.js 15 / React 19)

Loads when working under `frontend/`. See root `../CLAUDE.md` for product context and `../STATE.md` for current status.

## Conventions
- **No `any`** (use `unknown` + narrow). No emoji, no decorative comments.
- Logger: `import { logger } from '@/lib/logger'` — never `console`.
- Files ≤600 lines, functions ≤60 lines.
- Keep it lint-clean + tsc-clean: `npx eslint .` and `npx tsc --noEmit` before committing.

## Design system (match this)
- Accent is **LIME `#C7F000`** via `cue-*` tokens in `app/globals.css` — NOT orange. Use `cue-lime`, `cue-surface`, `cue-raised`, `rounded-cue`, `text-cue-muted/faint`, etc.
- Framer Motion for animation; Lottie (`lottie-react`) for the animated worker/step art (lime-recolored under `public/animations/`).

## Map
- **Live studio:** `contexts/ResilientStudioContext.tsx` (session orchestration), `lib/streaming/LiveKitManager.ts` (single WebRTC runtime), `app/studio/[sessionId]/` (room + `lobby/`).
- **Recording:** `lib/recording/` — `RecordingOrchestrator` + `LocalRecorder` + `RecordingUploadWorker` (single-blob → R2 multipart).
- **Video FX:** `lib/video/ChromaKeyProcessor.ts` (WebGL green-screen as LiveKit TrackProcessor) + `@livekit/track-processors` + MediaPipe/TF segmentation (`public/mediapipe/`).
- **Dashboard:** `app/dashboard/` — projects (Studios list + `[id]` detail + `new`), schedule, **grow** (AI workers — mock), analytics, hosting.
- **Data:** REST via `lib/api.ts`/`apiFetch`; GraphQL (`lib/graphql/`, Apollo) only for nested reads.
- **AI engine surfaces (mock today):** `app/dashboard/grow/page.tsx`, `components/redesign/ClipRail.tsx`.

## Data fetching
REST by default. GraphQL only for nested/relational reads (project-with-sessions-and-recordings, transcripts). See `../API_DESIGN.md`.
