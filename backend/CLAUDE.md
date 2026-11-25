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
- Resuming: an added file's multipart upload stores `fingerprint` ("lm:<lastModified>;h:<sha256 of first+last MB>") and `partSize`. `GET /api/uploads/multipart` lists the caller's unfinished added files (never take segments) with the parts held (`services/multipartResume/openUploads.ts`); the browser's upload tray (frontend `lib/upload/uploadQueue.ts`) resumes one when the same file is chosen again, sending only missing parts. `DELETE /api/uploads/multipart/:id` discards (tolerates NoSuchUpload). The hourly `cleanupStaleUploads` (r2Service) aborts added files 7 days after their last activity and take segments a day after start (`services/multipartResume/resumable.ts`); keep any R2 lifecycle rule for incomplete multipart uploads at 8+ days. A re-sent part replaces its recorded ETag.
- `queues/mediaPrepareQueue.ts` -> `services/media/prepare.ts`: stores duration (float), size as shown, rotation, codecs, fps, keyframe gap on the Track; decides a browser copy (`media/preview.ts`) stored at `uploads/proxies/<trackId>.mp4|m4a` (`Track.proxy`); `Recording.prep` says preparing / editable / error; then the transcript starts by itself (`services/autoTranscript.ts`, same rules as the button via `services/transcriptStart.ts`).
- Playback asks `/api/stream/track/:id?v=preview` (the copy when there is one); downloads and export read the original.
- Several files of one moment ("Together, same moment" in Add recordings): `POST /api/recordings/multitrack` makes one take with a slot per file and a person per name (`services/multitrack/multitrackImport.ts`); each upload carries `multitrack=<recordingId>:<slot>` on either route and lands in its slot; the last one starts `queues/multitrackSyncQueue.ts` -> `services/multitrack/multitrackJob.ts`: envelope xcorr then GCC-PHAT windows (`syncMath.ts`), placed through the file most others matched (`syncPlan.ts`), drift corrected by a rate change, each file padded to the take's start (`alignRender.ts`), tracks made per person. `GET /api/recordings/:id/multitrack` and `POST .../multitrack/nudge` move a file by hand and rebuild it. Checks: `services/multitrack/__checks__/`.
- Sync by sound in the editor: `POST /api/edits/:id/angle-sync {reference, files}` (owner only, all tracks of one owned recording, one sync per user at a time, at most 8 files) runs in the request: the first 10 min of each file decoded from a signed link, each measured against the reference (`services/multitrack/angleSync.ts`, same syncMath engine). Nothing is rendered: the editor stores `doc.camOffsets[trackId]` (seconds a camera's picture plays later; `utils/camOffsets.ts`), the export reads that tile's file earlier (`planTimeline.ts shifted`, `planChunks.ts shiftedLayer`; black before the file starts). Not applied yet in the FCPXML/XMEML timeline export or to removed-background masks. Checks: `angle-sync.check.ts`, `export/__checks__/export-cam-offsets.check.ts`.

## Studio take segments
- The browser streams each segment while it records (frontend `lib/upload/streamingSegment.ts`): `initiate` with `totalParts: 1, fileSize: 0`, parts of exactly 8 MiB (R2 needs equal parts) PUT as they fill, then `finalize {totalParts}`; for take segments finalize checks parts 1..n are all in, sets the count, and a repeat after a lost answer returns success (`controllers/multipartController.ts settleSegmentParts`).
- `POST /api/recordings/takes/:id/complete` takes `lost: {stream: [{index,startMs,durationMs}]}` for segments the browser could never upload: assembly stitches the rest (the stitcher pads the hole) and stores `takeParts.<user>.gaps`; `GET .../status` returns `gaps` and `truncated`. Any other missing segment is 409; the client waits 60 s before declaring it lost. Pure rules: `services/takeGaps.ts`, check `services/__checks__/take-gaps.check.ts`.

## AI writing (LLM layer)
- `services/llm/`: one client (`client.ts`) over the Messages REST API with fetch (`transport.ts`, no SDK dependency), structured JSON output validated against the schema (`jsonSchema.ts`), retry with backoff on 429/5xx/no answer, one more try on a schema-breaking answer, every answered call metered to `LlmUsage` (tokens + estimated cost, `pricing.ts`). Models: `claude-sonnet-5-5` (default), `claude-haiku-5-5` (chunk summaries). Prompts are typed functions in `prompts.ts`; long transcripts are chunked and summarised to a token budget (`transcriptBudget.ts`).
- Off unless `ANTHROPIC_API_KEY` is set: `getLlm().available` is false and generate endpoints answer 503 "AI writing is not set up on this server". Monthly cap per plan: `aiWritingUsd` in `config/plans.ts` (refused with 402 only when `USAGE_ENFORCE`).
- Titles & description: `services/metadata/` + `models/MetadataDraft.ts`; `GET|PATCH /api/recordings/:id/metadata`, `POST .../metadata/generate {replace?}` (409 when the owner edited it). Chapters (ChapterSet) become the YouTube timestamps. Check: `services/llm/__checks__/llm-client.check.ts` (fake transport).

## Email and invites
- `EMAIL_MODE=send|outbox` (config/env.ts; unset = send, NODE_ENV=test = outbox). Outbox writes each email as JSON (to, subject, html, text, icalEvent) to `EMAIL_OUTBOX_DIR` (default `backend/.outbox`) and sends nothing (`services/emailOutbox.ts`). Sending mode refuses reserved test domains (example.test, *.invalid, example.com). `/health/live` reports `emailOutbox: true` in outbox mode; e2e checks it.
- Invites (`services/sessionInvites.ts`): calendar file from `services/inviteIcs.ts`, METHOD:REQUEST, UID `<sessionId>-<email>@cue`, SEQUENCE `Session.inviteSequence`. `services/bookingChanges.ts`: a moved booking re-sends REQUEST (SEQUENCE+1); a cancelled or deleted booking, and `DELETE /api/sessions/:id/invites/:email`, send METHOD:CANCEL (SEQUENCE+1). Reminders skip cancelled sessions and removed people. Checks: `services/__checks__/invite-ics.check.ts`, `email-outbox.check.ts`.

## Support chat (green room / studio)
- Frontend `components/support` (`<SupportChat page sessionId role checks trigger>`, `openSupportChat()`); diagnostics built and shown by `lib/support/supportContext.ts`. Model `models/SupportThread.ts` (messages embedded, status open/closed, TTL 180 days after the last message).
- Person (behind `protect`, guests included): `GET /api/support/threads` (latest 5 + `accountEmail`), `POST /api/support/threads {body, context?, replyEmail?}`, `POST /api/support/threads/:id/messages {body, replyEmail?}`, `GET /api/support/threads/:id` (owner only; anyone else's is 404). Limits: `supportThreadLimiter` 10/h, `supportMessageLimiter` 60/h per user; 100 messages per thread. Rules: `services/support/supportRules.ts` (context whitelist, guest `*.invalid` identities are never a reply address, follow-ups email the team at most every 15 min).
- Team: a new thread (or a closed one written to again) emails `SUPPORT_EMAIL` via emailService (outbox in dev); unset = logged only. No admin page: reply with `curl -X POST $SUPPORT_API_URL/api/support/internal/threads/<id>/replies -H "X-Support-Key: $SUPPORT_REPLY_KEY" -H 'Content-Type: application/json' -d '{"body":"...","close":false}'` (read a thread: `GET .../internal/threads/<id>` with the same header). The reply is pushed to the person's open tabs (`support:reply` on `user:<id>`) and emailed to their reply address. Without `SUPPORT_REPLY_KEY` the internal routes are 404. Checks: `services/support/__checks__/` (rules pure, threads 'db').

## Editor media bin and export codecs
- Bin (`controllers/mediaBinController.ts`, `services/mediaBin/`, `models/MediaFolder.ts`): `GET /api/edits/:id/bin[?show=]` (items with `upload`, folders of the edit's show), `GET .../bin/shows`, `POST|PATCH|DELETE .../bin/folders[/:folderId]` (delete moves items to the top, deletes no media), `PUT .../bin/items/:rid/folder {folderId|null}`, `PATCH .../bin/items/:rid {name}` (uploads only), `DELETE .../bin/items/:rid` (uploads only; 409 `in-use` with `edits` while any of the owner's edits plays it; else `services/recordingDelete.ts`, the Library's delete). An edit may use recordings of any of the owner's shows (`services/editSources.ts` ownerShows), never another account's. Checks: `services/mediaBin/__checks__/` (rules pure, folders 'db').
- Codecs (`services/export/codecs.ts`): video exports in H.264 MP4 (default), HEVC MP4 (hvc1), ProRes 422 MOV (PCM sound), VP9 WebM (Opus); quality standard/high/small. Chunks are encoded in the final container and joined without re-encoding. `Export.codec`/`quality` absent = H.264 standard. Offered codecs come from `ffmpeg -encoders` (sharpness endpoint `codecs`). Checks: `export-codecs.check.ts`, `export-codecs-render.check.ts`.

## Known latent bugs
- None listed. (The old entries are fixed: `createRecordingFromUpload` set `sessionId`, the chunk upload controller and the chunk-based `POST /api/recordings` are gone.)
