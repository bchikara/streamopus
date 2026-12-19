# "We never train AI models on your content": what it rests on

Written 2026-12-06 (tracker ux-ai-trust). The public line "We never train AI models on your content." appears in Settings > Privacy & data, Settings > AI services and on the pricing page (`frontend/components/tape/settings/NoTrainingNote.tsx`). **The wording is not final: owner and lawyer to confirm** (`docs/OWNER_ACTIONS.md` 4.24). This file lists every path by which Cue sends a creator's content to an AI system, and the provider setting that keeps it out of training. Nothing here has been confirmed with a vendor in writing yet; the "Confirm" column is the owner's to tick.

Why it matters: 69% of creators fear their content will be used to train AI without permission (Adobe, 2025; `reports/Creator tool user needs.md`). Zoom's 2023 terms change shows that vague training language alone forces public reversals.

## What "your content" covers

Recordings and their tracks, voices (including voice clones and their consent recordings), transcripts, translations, clips, edits, exports, titles and posts, comments pulled into the Engager, and meeting notes.

## Cue itself

Cue trains no model. No code path collects content into a training set; the only stored AI data is usage metering (`LlmUsage`: token counts and cost, no prompt text) and the AI activity log, which reads the workers' own rows.

## Every AI call path

| Path | Code | What is sent | Provider setting that keeps it out of training | Confirm |
|---|---|---|---|---|
| AI writing: titles, descriptions, chapters, show notes, repurposing, moment scoring, Publisher copy, Engager drafts, comment mood ("Read with AI"), post copy "Fix it", meeting notes and assistant, Ask the editor (edit suggestions) | `backend/src/services/llm/` (Anthropic Messages API, `api.anthropic.com`) | Transcript text, comment text | Anthropic's Commercial Terms: inputs and outputs of the API are not used to train models. No opt-in to any feedback or training programme. Sign the DPA. | [ ] 2.2 |
| Transcription, local (default) | `transcription-service/` (Whisper on Cue's own servers) | Audio | Runs on Cue's hosts; nothing leaves them. | n/a |
| Transcription, Deepgram | `services/aiProviders/transcribers.ts` | Whole take as FLAC | Every request sends `mip_opt_out=true` (Deepgram Model Improvement Program opt-out). Check pinned in `__checks__/ai-transcribers.check.ts`. | [ ] 2.3 |
| Transcription, AssemblyAI | same | Whole take | No per-request flag. Ask AssemblyAI in writing to exclude the account from model training before switching it on. | [ ] 2.3 |
| Transcription, OpenAI | same | 5-minute pieces | OpenAI API data is not used for training by default. Do not opt in to data sharing in the OpenAI org settings. | [ ] 2.3 |
| Translation, DeepL | `services/aiProviders/translators.ts` | Transcript text | DeepL API **Pro** does not use texts for training. API **Free** keys (`:fx`) may be: production refuses a `:fx` key (`config.ts trainingRefusal`, check in `ai-provider-config.check.ts`). | [ ] 2.4 |
| Translation, Google Cloud | same | Transcript text | Google Cloud Translation under the Cloud data processing terms: customer data is not used to train Google's models. | [ ] 2.4 |
| Translation, local-dev | `translation-service/` | Transcript text to Google's public translate endpoint | Unofficial endpoint, no terms at all. Refused in production (`LICENCE_BLOCKED`). Dev only. | n/a |
| AI voices, Azure Speech | `services/aiProviders/voices.ts` | Text | Microsoft does not use Azure Speech inputs to train its models. | [ ] 2.5 |
| AI voices, Google Cloud TTS | same | Text | Cloud data processing terms, as above. | [ ] 2.5 |
| AI voices, ElevenLabs | same | Text | ElevenLabs' standard terms let it use inputs to improve its services unless the account is under an agreement that excludes it (zero-retention or enterprise terms). **Do not switch ElevenLabs on in production until that is signed**; Azure is the recommended provider. | [ ] 2.5 |
| AI voices, local-dev | `tts-service/` (Coqui XTTS) | Text, and for its `/clone` endpoint a reference recording | Runs on Cue's hosts; refused in production for licence reasons. The backend never calls `/clone`; voice clones in the product go through `services/voiceClone/` and need recorded consent. | n/a |
| Audio enhance, Auphonic | `services/aiProviders/enhancers.ts` | Mixed take | Signal processing, not a trained-on-upload model; confirm Auphonic's terms exclude training and set the shortest file retention. | [ ] |
| AI avatars, Tavus | `services/aiProviders/avatars.ts` | A clip of the creator, with their consent statement | Training a model **of that person, for that person** is the feature (consent in `utils/avatarRules.ts`). Confirm Tavus does not use the clip to train its general models, and that deleting the avatar deletes the model (Cue calls delete). | [ ] |
| Voice clones | `services/voiceClone/` | Nothing yet: consent is recorded and stored; no clone is made at a provider | When a cloning provider is added it must be on terms that exclude training, and only voices with consent on file may be sent (`requireConsent`). | n/a |
| Product analytics (PostHog) | `services/analytics/` | Usage events, never recordings, transcripts or posts | Not AI training; listed for completeness (lawyer 4.8). | n/a |
| Error reports (Sentry) | `server.ts` | Stack traces; may include a short request path | Not AI training; keep "send default PII" off. | n/a |

## Camera effects (vfx-bg-blur-virtual)

- Background blur, background images and green screen run in the person's own browser. Green screen is Cue's own WebGL code. Blur and images use MediaPipe's selfie segmenter (Apache-2.0) through `@livekit/track-processors`.
- Since 2026-12-10 the models and the WASM runtime are served from Cue's own origin (`frontend/public/mediapipe`, paths in `frontend/lib/video/modelAssets.ts`). Before that, every browser that turned on blur fetched the model from `storage.googleapis.com` and the runtime from `cdn.jsdelivr.net`, which told those companies the person's IP address and that they used Cue. No camera frame was ever sent; now no request goes to them either.
- The editor's background removal (`components/tape/edit/background/segmenter.ts`) and the export (`backend/services/export/segmenter.ts`, from `backend/assets/segmentation` and node_modules) use the same files.
- Works with no internet (a local network install): nothing is fetched from outside.
- Auto-framing (vfx-auto-framing, `frontend/lib/video/faceTracker.ts`) runs MediaPipe's BlazeFace short-range face detector (Apache-2.0, `blaze_face_short_range.tflite`, float16 version 1) in the browser from the same folder, a few times a second on the CPU. Only face boxes are used, to move the crop; no frame, face or box leaves the browser or is stored.
- Pinned: `frontend/public/mediapipe/MANIFEST.json` lists every file with its SHA-256 and size; `frontend/lib/video/__checks__/model-assets.check.mjs` (in `scripts/run-checks.mjs`) fails when a file is missing, changed or unlisted, when the installed `@mediapipe/tasks-vision` is another version, when code points at Google or a CDN again, or when the build is set to write into `public/mediapipe`.
- Headers (`frontend/next.config.js`): the files are same-origin only (`Cross-Origin-Resource-Policy: same-origin`), `Content-Security-Policy: default-src 'none'; sandbox` (a file opened on its own runs nothing), `nosniff`; the versioned runtime folder is cached for a year.

To update the runtime or a model:
1. Bump `@mediapipe/tasks-vision` in `frontend/package.json` and `backend/package.json` (LiveKit's track-processors pins its own; keep them equal, the check compares).
2. Copy `node_modules/@mediapipe/tasks-vision/wasm/*` to `frontend/public/mediapipe/tasks-vision-<version>/`, delete the old folder, set `TASKS_VISION_VERSION` in `modelAssets.ts`.
3. For a model, download the numbered version (never `latest`) from `storage.googleapis.com/mediapipe-models/image_segmenter/<name>/float16/<n>/` (the face detector: `face_detector/blaze_face_short_range/float16/<n>/`), and copy `selfie_segmenter.tflite` to `backend/assets/segmentation` too (export-background check).
4. Rewrite the sums and sizes in `MANIFEST.json`, run the check.

## Rules for anyone adding a provider

1. Add a row here before the code lands, with the setting that keeps content out of training.
2. If a provider's free or default tier allows training, refuse that tier in production the way `trainingRefusal` refuses DeepL Free keys.
3. Add the vendor to the sub-processor list (OWNER_ACTIONS 4.14).
