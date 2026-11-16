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

## Known latent bugs (unfixed — see `../STATE.md`)
- `chunkUploadController` enqueues `tempRecordingId`; consumer reads `recordingId` → undefined.
- `createRecordingFromUpload` doesn't set `sessionId` on the Recording.
- Stale chunk-based `POST /api/recordings` unused by the new multipart flow.
