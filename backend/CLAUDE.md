# Backend — StreamOpus (Node + Express + Mongo)

Loads when working under `backend/`. See root `../CLAUDE.md` for product context and `../STATE.md` for current status.

## Conventions
- **No `any`** (use `unknown` + narrow). No emoji, no decorative comments.
- Logger: `import { logger } from '@/utils/logger'` — never `console`.
- Env: `import { env } from '@/config/env'` — never `process.env.X`. Add new vars to `config/env.ts` (fails fast at boot on missing required vars).
- Files ≤600 lines, functions ≤60 lines.
- Keep lint-clean + tsc-clean: `npx eslint .` and `npx tsc --noEmit` before committing.

## API rule (`../API_DESIGN.md`)
- **REST only.** GraphQL was removed on 2026-11-15 (owner decision); do not add it back.
- Every endpoint is REST under `/api`: auth, OAuth, uploads (`/api/uploads/multipart` for resumable ones), binary, CRUD, job triggers.

## Structure
- `controllers/` — thin HTTP handlers (one per domain). `routes/` — wire them up.
- `socket/handlers/` — per-domain (session, participant, recording, chat, audio, mediaState, playback) + `sharedState`.
- `models/` — Project, Session, Recording, Track, Transcript, User, Participant, MultipartUpload, etc.
- `services/` — business logic (r2Service, ffmpegService, transcription/translation, aiVoiceService, SessionStateService, emailService…).
- `queues/` — BullMQ workers. Cascade: `finalizeRecording → audioExtraction → waveform → transcription → audioTranslation`.
- `config/env.ts`, `middleware/` (rate limiting on auth).

## Added files (Library uploads)
- Two routes, one pipeline: `POST /api/upload` (files up to 10 MB from the Library, one request) and `/api/uploads/multipart` (larger, resumable) both read the file by content (`services/media/admit.ts`, ffprobe; names and browser types are ignored), enforce `UPLOAD_MAX_GB` (default 10) and the plan's storage, then call `createRecordingFromFile` (`services/uploadRecordingService.ts`).
- `queues/mediaPrepareQueue.ts` -> `services/media/prepare.ts`: stores duration (float), size as shown, rotation, codecs, fps, keyframe gap on the Track; decides a browser copy (`media/preview.ts`) stored at `uploads/proxies/<trackId>.mp4|m4a` (`Track.proxy`); `Recording.prep` says preparing / editable / error; then the transcript starts by itself (`services/autoTranscript.ts`, same rules as the button via `services/transcriptStart.ts`).
- Playback asks `/api/stream/track/:id?v=preview` (the copy when there is one); downloads and export read the original.
- Several files of one moment ("Together, same moment" in Add recordings): `POST /api/recordings/multitrack` makes one take with a slot per file and a person per name (`services/multitrack/multitrackImport.ts`); each upload carries `multitrack=<recordingId>:<slot>` on either route and lands in its slot; the last one starts `queues/multitrackSyncQueue.ts` -> `services/multitrack/multitrackJob.ts`: envelope xcorr then GCC-PHAT windows (`syncMath.ts`), placed through the file most others matched (`syncPlan.ts`), drift corrected by a rate change, each file padded to the take's start (`alignRender.ts`), tracks made per person. `GET /api/recordings/:id/multitrack` and `POST .../multitrack/nudge` move a file by hand and rebuild it. Checks: `services/multitrack/__checks__/`.

## Known latent bugs
- None listed. (The old entries are fixed: `createRecordingFromUpload` set `sessionId`, the chunk upload controller and the chunk-based `POST /api/recordings` are gone.)
