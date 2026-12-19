# Cue: monitoring, alerts and backups

What to watch in production, where the signal comes from, and when to page someone. The thresholds are **starting assumptions**: set them now, look at real traffic after two to four weeks, then tighten or loosen. Code: `backend/src/services/monitoring/`, `backend/src/services/health/`, `backend/src/services/healthChecks.ts`, `backend/src/services/backup.ts`, `backend/src/services/backupPolicy.ts`.

## Health endpoints

| Route | Use | Fails (non-200) when |
|---|---|---|
| `GET /health/live` | Liveness probe (restart the process when it stops answering). No outside calls. | Never; it only answers. Shows `uptimeSec` and each timed worker's state from memory. |
| `GET /health/ready` | Readiness probe (load balancer) and the metrics scrape target. Cached 10 s. | **Only** when a hard dependency is down: `mongodb`, `redis`, `storage` (R2). Answers 503. |
| `GET /health` | Same as `/health/ready` (older name; the browser's reachability probe uses it). Also carries `core`/`services`, the older field names. | Same as ready. |

`/health/ready` body:

- `ok`, `status`: `ok` / `degraded` (something soft is wrong, still serving) / `down` (a hard dependency is down).
- `hard`: `mongodb`, `redis`, `storage`.
- `soft`: `livekit`, `transcription`, `translation`, `tts`, and `backups` when `BACKUP_ENABLED` (the weekly restore drill passed in the last 8 days).
- `queues.<name>`: `state` (`ok`, `backlog`, `failing`, `unknown` = Redis read failed, `not-loaded` = this process never loaded it), `waiting`, `active`, `delayed`, `failedTotal`, `oldestWaitingSec` (how long the oldest job ready to run has waited), `failed15m`, `maxWaitMin`.
- `workers.<name>`: timed loops that are not queues. `state` (`ok`, `stale` = missed 3 runs, `error` = last run failed and none succeeded since, `idle`, `not-started`), `lastRunAgoSec`, `lastError`, `load` (meeting transcription: `running`, `waiting`).
- `signals.<name>`: counts in this process over the last 15 and 60 minutes (`last15m`, `last60m`): `queue-failed:<queue>`, `queue-done:<queue>`, `queue-stalled:<queue>`, `egress-failure`, `livekit-join-failure`, `transcription-down`, `r2-error`, `http-5xx`, `http-response`, `socket-error`.

Worker processes (`PROCESS_ROLE=worker`, docs/DEPLOY.md "Processes") answer the same two routes on `WORKER_HEALTH_PORT` (8001) and report the queues and loops they run; a stopping process answers `/health/ready` with 503 `draining` while it finishes its work.

Signals are per instance. With several servers, scrape every instance and sum. Queue counts are shared (Redis), so read them from any one instance.

## What is covered

Queues (all of `backend/src/queues/`, enforced by `health-aggregate.check.ts`): take assembly, clip render (clips and audiograms), quote-video, podcast (episode prepare and publish), backup copy, media prepare, clip detection, transcription, audio extraction, waveforms, audio translation, editor exports, footage, clean sound, multitrack sync, program recording, recording processing, link import, meeting action item reminders (delayed until 9:00 on the due day), database backup.

Timed workers: invite and webinar reminders tick (also issues certificates), unfinished-upload notice sweep, live stream health monitor (idle when no stream), stream usage meter, retention sweeps, export recovery, meeting live transcription (on demand).

## Alerts

Evaluate every minute against `/health/ready` (or the equivalent metrics if a scraper turns them into series). "For" means the condition must hold that long before alerting.

| Alert | Condition (starting assumption) | For | Severity |
|---|---|---|---|
| Instance not ready | `/health/ready` not 200 | 2 min | Page |
| Instance not alive | `/health/live` no answer | 1 min | Page (and restart) |
| Take assembly backlog | `queues.take-assembly.oldestWaitingSec` > 600 (10 min) | 5 min | Page: people are waiting for their recordings |
| Program recording backlog | `queues.program-recording.oldestWaitingSec` > 600 | 5 min | Page |
| Backup copy backlog | `queues.backup-copy.oldestWaitingSec` > 900 | 10 min | Ticket |
| Media prepare backlog | `queues.media-prepare.oldestWaitingSec` > 600 | 10 min | Ticket |
| Recording processing / audio extraction / waveforms backlog | `oldestWaitingSec` > 600 | 10 min | Ticket |
| Clip render backlog (clips, audiograms) | `queues.clip-render.oldestWaitingSec` > 900 | 10 min | Ticket |
| Quote video backlog | `queues.quote-video.oldestWaitingSec` > 900 | 10 min | Ticket |
| Podcast publish backlog | `queues.podcast.oldestWaitingSec` > 900 | 5 min | Page if an episode is scheduled within the hour, else ticket |
| Link import backlog | `queues.url-import.oldestWaitingSec` > 900 | 10 min | Ticket |
| Clip detection / transcription / translation backlog | `oldestWaitingSec` > 1800 | 15 min | Ticket |
| Exports / footage backlog | `oldestWaitingSec` > 1800 | 15 min | Ticket |
| Clean sound / multitrack sync backlog | `oldestWaitingSec` > 1200 | 15 min | Ticket |
| Database backup queue stuck | `queues.db-backup.oldestWaitingSec` > 3600 | - | Ticket |
| Failed jobs | any queue `state = failing` (`failed15m` >= the queue's `maxFailed15m`: 1 for db-backup, 2 for take-assembly, podcast, backup-copy, multitrack-sync, program-recording, 3 for most, 5 for waveforms and link import) | - | Ticket; page for take-assembly and program-recording |
| Failed job rate | sum of `queue-failed:*` / (`queue-failed:*` + `queue-done:*`) over 60 min > 5% (with at least 20 jobs) | 15 min | Ticket |
| Stalled jobs | any `queue-stalled:*` last15m > 0 | - | Ticket (a worker died mid-job; check memory and ffmpeg) |
| Egress failures | `egress-failure` last15m >= 3 | - | Page while anyone is live: streams are failing to start or destinations dropping |
| LiveKit room join failures | `livekit-join-failure` last15m >= 5, or `soft.livekit = error` | 3 min | Page: nobody can join a studio |
| Transcription down | `soft.transcription = error` for 5 min, or `transcription-down` last15m >= 10, or `workers.meeting-transcription.state = error` | 5 min | Ticket; page during business hours if meetings are running |
| Translation / TTS down | `soft.translation` or `soft.tts` = error | 15 min | Ticket |
| R2 errors | `r2-error` last15m >= 10 (5xx and network errors only; a 404 is not counted) | - | Page: uploads and playback fail |
| 5xx rate | `http-5xx` / `http-response` over 15 min > 2% (with at least 200 answers) | 10 min | Page; > 0.5% ticket |
| Worker stale or failing | any `workers.*.state` = `stale` or `error` | 10 min | Ticket (`invite-reminders` stale: reminders and certificates stop; `upload-watch`: hosts are not told of stuck uploads) |
| Stream health monitor stuck | `workers.stream-health.state = stale` | 1 min | Page while anyone is live |
| Backups | `soft.backups = error` (no passing restore drill in 8 days, or the newest backup is over 26 h old) | - | Ticket, same day |
| Sentry error spike | new issue, or an issue over 50 events/hour | - | Ticket (Sentry alert rule) |

## Error reports (Sentry)

Off until `SENTRY_DSN` (backend) and `NEXT_PUBLIC_SENTRY_DSN` (frontend) are set.

- Every `logger.error`, every uncaught error, every queue job that throws, every socket handler that throws or rejects, and every failing timed loop is reported.
- Tags: `feature` (queue feature, `socket`, `studio-panel`, the worker name), `queue`, `jobId`, `attempt`, `kind`, `event` (socket event name), `panel` (frontend), and `session` / `recording` / `take` / `item` as a keyed hash (HMAC with the server secret, 12 hex): reports group by session without the id leaving.
- Breadcrumbs: job started, job steps (`step()` from `services/monitoring/context.ts`, e.g. each take stream assembled, clip vs audiogram render), job threw; `socket <event>` for socket handlers.
- Nothing personal: `services/monitoring/scrub.ts` and `frontend/lib/monitoring/scrub.ts` replace emails, bearer/JWT tokens, secret query values (`token`, `code`, `key`, signatures) and IP addresses in all text; drop values under keys such as email, name, userName, guestName, token, password, cookie, ip; remove request bodies, cookies, query strings and all headers but a few harmless ones; keep the user by id only. A job error is reported once (the queue's own failed log within 10 s is dropped as an echo).
- Frontend: each studio side panel (people, chat, media, stream, health, script, show, whiteboard, polls and Q&A, settings, invite, Go live, producer live, meeting transcript) sits in its own error boundary (`components/studio/PanelBoundary.tsx`). A crash shows "This panel stopped working. Your call and recording are fine." with Try again and Close, and is reported with `feature=studio-panel`, `panel`, and the session hash.

## Database backups

Daily `mongodump` at 03:00 UTC to R2 `backups/mongo/`, kept `BACKUP_KEEP_DAYS` (30); weekly restore drill Sundays 04:30 UTC (`BACKUP_ENABLED=true`). Manual: `npm run backup`, `npm run backup:verify`, `npm run restore -- <key|latest> <uri>` (in the production image: `node dist/backupCli.js`, `... verify`, `... restore <key|latest> <uri>`).

Collections are decided in `backend/src/services/backupPolicy.ts`; `backup-collections.check.ts` loads every Mongoose model and fails if a collection has no decision.

- **Kept** (restored as they were), including everything added this week: workspaces and invites, comments, share links, approvals, activity, podcasts / episodes / downloads, webinars / registrants / certificates, meetings, assets and asset folders, whiteboards, quote cards, clip presets, stream reports, interactions (polls and Q&A), slide notes, plus all older collections.
- **Left out** (`--excludeCollection`):
  - `takeavsignals`, `trackpeaks`, `trackshots`: caches rebuilt from the media on first use.
  - `refreshtokens`: a restore would revive sign-ins ended since the backup; after a restore everyone signs in again.
  - `phoneuploads` (30-minute links), `urlimports` (7-day progress rows).
- **Restore drill**: restores the newest backup into `<db>_restore_check`, compares every collection with the counts saved at backup time (allowed drift max(5, 1%)), prints a per-collection table (`npm run backup:verify`: name, records at backup, records restored), fails on a missing collection or a bigger drop, fails if the newest backup is over 26 h old, then drops the scratch database. A left-out collection present in an older backup is a note, not a failure.

## Media in R2 (owner to configure)

The database backup holds no media. Recordings, exports, clips, podcast audio, certificates' images and backup copies live in the R2 bucket. In the Cloudflare dashboard:

1. **Object versioning / protection**: R2 has no per-object version history like S3. Protect against deletes with **bucket lock rules** (retention on prefixes `uploads/`, `recordings/`, `exports/`, e.g. 7 days) so an accidental or malicious delete can be recovered within that window; or copy nightly to a second bucket in another account (rclone or a Worker) for a real off-account copy.
2. **Lifecycle rules**: abort incomplete multipart uploads after **8 days or more** (the app's own cleanup aborts added files at 7 days; a shorter rule would break resumable uploads). Expire `backups/mongo/` after 35 days as a backstop to `BACKUP_KEEP_DAYS`. Do not add expiry rules on media prefixes; retention is done by the app (`docs/legal/DATA_RETENTION.md`).
3. **Separate credentials** for the backup writer if possible, and keep a copy of the newest database backup outside R2 (Atlas snapshots, or a weekly download).

## Owner to configure

- `SENTRY_DSN` (backend) and `NEXT_PUBLIC_SENTRY_DSN` (frontend); in Sentry, alert rules for new issues and spikes.
- A scraper or uptime monitor on `/health/live` and `/health/ready` of each instance, with the alert table above.
- `BACKUP_ENABLED=true` on exactly one worker host that has `mongodump`/`mongorestore` and room for a second copy of the database.
- R2 bucket lock and lifecycle rules as above; an off-account copy if wanted.

## Status page and incident notices (prod-support)

- Public `/status` reads `GET /api/status`: five plain components (website and saving; recording and uploads; live studio; transcripts, edits and clips; publishing) worked out from `/health/ready` (`services/support/statusRules.ts`), cached 30 s. No hosts, queue names, counts or error text are shown.
- During an incident a staff member posts one sentence from the support inbox (Status notice): it raises the overall line, shows on `/status` and as a "Known issue" line in support chat. Mark resolved when done; resolved notices stay 90 days as history.
- An outside status page (Instatus, Better Stack) can replace it: set `NEXT_PUBLIC_STATUS_PAGE_URL` and `/status` redirects there. The uptime monitor (B6) should still watch `/health/ready` directly.
