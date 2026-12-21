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
- **Live auto-framing (vfx-auto-framing):** `CameraLook.frame` (per camera, each person their own; toggle in the camera menu and Visual effects, `components/studio/effects/AutoFrameToggle.tsx`). `lib/video/faceTracker.ts` runs BlazeFace short range (self-hosted `public/mediapipe/blaze_face_short_range.tflite`, in MANIFEST) on the CPU 5x a second (2x on low power); `liveFraming.ts` (pure, the clip auto-framing's still zone + dwell + critically damped spring, check `live-framing.check.mjs`) moves a crop drawn by the same GradedProcessor pass. No face: whole picture. e2e `e2e/auto-framing.spec.ts`.
- **Dashboard:** `app/dashboard/` — projects (Studios list + `[id]` detail + `new`), schedule, publish (Publish place: Posts with the Publisher worker `components/tape/publish/PublisherPanel.tsx`, Comments, Results; `components/tape/publish/PublishPage.tsx`), grow and analytics (redirect to Publish, `lib/nav/oldRoutes.ts`), hosting.
- **Tools and findability (owner 2026-12-19):** one registry `lib/tools/registry.ts` feeds the Tools hub (`/dashboard/tools`, `components/tape/tools/ToolsPage.tsx`, visible search that answers "can Cue ..."), ⌘K (`toolCommands`, `helpAnswers` in `home/CommandK.tsx`; a take page adds its own actions via `AppBar commands`), quick actions on Library rows and the take page (`tools/QuickActions.tsx`, results open on their tab and `[data-tool-target]`), and Drop a file on Today/Library (`tools/DropFile.tsx` -> Uploads show -> `ToolChooser`). Getting started is 4 items opened only from the app bar launcher (`onboarding/ChecklistLauncher.tsx`, rules `lib/onboarding/checklist.ts`; below md from the account menu row, `app/AccountMenu.tsx` + `lib/nav/appBarSignals.ts`); never auto-open it. Phone app bar (below md): workspace, Search, notifications, account only; Ask Cue, Getting started, What's new and Talk to a person sit in the account menu (e2e `app-bar-phone.spec.ts`). Check `lib/tools/__checks__/tools.check.mjs`.
- **Ask Cue (agent panel):** `components/tape/agent/AskCuePanel.tsx` (non-modal sheet mounted by the app bar; `openAskCue({task, start})` from `lib/agent/view.ts`), opened by the app bar button, ⌘K ("Ask Cue: <text>" when the text is not a command, `askCueCommand`), and "Turn into posts with Ask Cue" (take page header, Library row Tools menu). Steps, drafts and the model's words render as text only; approval cards (`ApprovalCard.tsx`, edit words/YouTube privacy, Approve/Decline with the token), `ApproveAll.tsx`, `RunHistory.tsx`; data `useAskCue.ts` (SSE + 3 s poll while running), REST `lib/agent/api.ts`. Check `lib/agent/__checks__/ask-cue-view.check.mjs`.
- **Data:** REST via `lib/api.ts`/`apiFetch`. No GraphQL (removed 2026-11-15).
- **AI workers:** Publisher is real (`components/tape/publish/PublisherPanel.tsx`); Clipper output is reviewed per session in the Library; the Engager is Publish > Comments (`components/tape/engage/`, YouTube, Instagram and Facebook).

## Data fetching
REST only. GraphQL and Apollo were removed on 2026-11-15; do not add them back.
