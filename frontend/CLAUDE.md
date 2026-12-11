# Frontend — StreamOpus (Next.js 15 / React 19)

Loads when working under `frontend/`. See root `../CLAUDE.md` for product context and `../STATE.md` for current status.

## Conventions
- **No `any`** (use `unknown` + narrow). No emoji, no decorative comments.
- Logger: `import { logger } from '@/lib/logger'` — never `console`.
- Files ≤600 lines, functions ≤60 lines.
- Keep it lint-clean + tsc-clean: `npx eslint .` and `npx tsc --noEmit` before committing.

## Design system (match this)
- Accent is **LIME `#C7F000`**, NOT orange. **The app uses the light "tape" theme everywhere, studio included** (owner, 2026-11-12): see root CLAUDE.md "Brand / design" and `components/tape/`. The dark `cue-*` tokens (`cue-surface`, `cue-raised`, ...) are the old theme; do not use them for new UI. Move screens over one feature at a time after research, never by flipping tokens globally.
- Framer Motion for animation; Lottie (`lottie-react`) for the animated worker/step art (lime-recolored under `public/animations/`).

## Map
- **Live studio:** `contexts/ResilientStudioContext.tsx` (session orchestration), `lib/streaming/LiveKitManager.ts` (single WebRTC runtime), `app/studio/[sessionId]/` (room + `lobby/`).
- **Recording:** `lib/recording/` — `RecordingOrchestrator` + `TakeRun` + `LocalRecorder`; each segment streams to R2 multipart WHILE recording (`lib/upload/streamingSegment.ts`, journal in `takeJournal.ts`, offline state `lib/upload/uploadLink.ts`).
- **Video FX:** `lib/video/ChromaKeyProcessor.ts` (WebGL green-screen as LiveKit TrackProcessor) + `@livekit/track-processors` + MediaPipe segmentation; models and WASM self-hosted in `public/mediapipe/` (pinned by `MANIFEST.json`, paths `lib/video/modelAssets.ts`, check `model-assets.check.mjs`; never load them from Google or a CDN).
- **Camera colour, looks, touch up (vfx-filters-luts-beauty):** `lib/video/cameraLook.ts` (pure: brightness/contrast/warmth + a built-in or imported `.cube` look baked into one 33-point LUT, per-camera memory in `MediaSettings.cameraLooks`, check `camera-look.check.mjs`), `GradedProcessor.ts` + `gradeShader.ts` (WebGL2 last stage before publish; blur/green screen run inside it as a swappable inner processor, so the output track and the recorder segment never change mid-take; frames over budget = low power, touch up off). `.cube` import reuses the editor's look library (`/api/edit-looks`, server parse `backend/src/utils/looks.ts parseCube`). UI `components/studio/effects/CameraLookSection.tsx` in Visual effects; e2e `e2e/camera-look.spec.ts`.
- **Dashboard:** `app/dashboard/` — projects (Studios list + `[id]` detail + `new`), schedule, publish (Publish place: Posts with the Publisher worker `components/tape/publish/PublisherPanel.tsx`, Comments, Results; `components/tape/publish/PublishPage.tsx`), grow and analytics (redirect to Publish, `lib/nav/oldRoutes.ts`), hosting.
- **Data:** REST via `lib/api.ts`/`apiFetch`. No GraphQL (removed 2026-11-15).
- **AI workers:** Publisher is real (`components/tape/publish/PublisherPanel.tsx`); Clipper output is reviewed per session in the Library; the Engager is Publish > Comments (`components/tape/engage/`, YouTube, Instagram and Facebook).

## Data fetching
REST only. GraphQL and Apollo were removed on 2026-11-15; do not add them back.
