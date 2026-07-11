# Backend — StreamOpus (Node + Express + Apollo + Mongo)

Loads when working under `backend/`. See root `../CLAUDE.md` for product context and `../STATE.md` for current status.

## Conventions
- **No `any`** (use `unknown` + narrow). No emoji, no decorative comments.
- Logger: `import { logger } from '@/utils/logger'` — never `console`.
- Env: `import { env } from '@/config/env'` — never `process.env.X`. Add new vars to `config/env.ts` (fails fast at boot on missing required vars).
- Files ≤600 lines, functions ≤60 lines.
- Keep lint-clean + tsc-clean: `npx eslint .` and `npx tsc --noEmit` before committing.

## API rule (`../API_DESIGN.md`)
- **GraphQL** only for nested/relational reads or field-precise fetches (projects, transcripts, recording-with-tracks, multipart-upload orchestration).
- **REST** for everything else: auth, OAuth, uploads, binary, simple CRUD, async job triggers.

## Structure
- `controllers/` — thin HTTP handlers (one per domain). `routes/` — wire them up.
- `socket/handlers/` — per-domain (session, participant, recording, chat, audio, mediaState, playback) + `sharedState`.
- `graphql/resolvers/` + `graphql/typeDefs/`.
- `models/` — Project, Session, Recording, Track, Transcript, User, Participant, MultipartUpload, etc.
- `services/` — business logic (r2Service, ffmpegService, transcription/translation, aiVoiceService, SessionStateService, emailService…).
- `queues/` — BullMQ workers. Cascade: `finalizeRecording → audioExtraction → waveform → transcription → audioTranslation`.
- `config/env.ts`, `middleware/` (rate limiting on auth).

## Known latent bugs (unfixed — see `../STATE.md`)
- `chunkUploadController` enqueues `tempRecordingId`; consumer reads `recordingId` → undefined.
- `createRecordingFromUpload` doesn't set `sessionId` on the Recording.
- Stale chunk-based `POST /api/recordings` unused by the new multipart flow.
