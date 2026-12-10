# AI, your media and outside services

What leaves Cue when AI features run, written for the privacy policy (`frontend/components/tape/legal-privacy.tsx`, section "AI and your recordings") and for legal review. Cue does not sell recordings and does not use them to train AI models.

## Camera effects (vfx-bg-blur-virtual)

- Background blur, background images and green screen run in the person's own browser. Green screen is Cue's own WebGL code. Blur and images use MediaPipe's selfie segmenter (Apache-2.0) through `@livekit/track-processors`.
- Since 2026-12-10 the models and the WASM runtime are served from Cue's own origin (`frontend/public/mediapipe`, paths in `frontend/lib/video/modelAssets.ts`). Before that, every browser that turned on blur fetched the model from `storage.googleapis.com` and the runtime from `cdn.jsdelivr.net`, which told those companies the person's IP address and that they used Cue. No camera frame was ever sent; now no request goes to them either.
- The editor's background removal (`components/tape/edit/background/segmenter.ts`) and the export (`backend/services/export/segmenter.ts`, from `backend/assets/segmentation` and node_modules) use the same files.
- Works with no internet (a local network install): nothing is fetched from outside.
- Pinned: `frontend/public/mediapipe/MANIFEST.json` lists every file with its SHA-256 and size; `frontend/lib/video/__checks__/model-assets.check.mjs` (in `scripts/run-checks.mjs`) fails when a file is missing, changed or unlisted, when the installed `@mediapipe/tasks-vision` is another version, when code points at Google or a CDN again, or when the build is set to write into `public/mediapipe`.
- Headers (`frontend/next.config.js`): the files are same-origin only (`Cross-Origin-Resource-Policy: same-origin`), `Content-Security-Policy: default-src 'none'; sandbox` (a file opened on its own runs nothing), `nosniff`; the versioned runtime folder is cached for a year.

To update the runtime or a model:
1. Bump `@mediapipe/tasks-vision` in `frontend/package.json` and `backend/package.json` (LiveKit's track-processors pins its own; keep them equal, the check compares).
2. Copy `node_modules/@mediapipe/tasks-vision/wasm/*` to `frontend/public/mediapipe/tasks-vision-<version>/`, delete the old folder, set `TASKS_VISION_VERSION` in `modelAssets.ts`.
3. For a model, download the numbered version (never `latest`) from `storage.googleapis.com/mediapipe-models/image_segmenter/<name>/float16/<n>/`, and copy `selfie_segmenter.tflite` to `backend/assets/segmentation` too (export-background check).
4. Rewrite the sums and sizes in `MANIFEST.json`, run the check.

## Other AI features

Transcription runs on Cue's servers by default (hosted providers only when the operator sets `TRANSCRIBE_PROVIDER`, `docs/AI_PROVIDERS.md`). Translation, AI voices, AI writing and avatars go to the provider named in Settings > AI services, only when the operator has turned that provider on. Each provider is listed in the privacy policy before media is sent to it.
