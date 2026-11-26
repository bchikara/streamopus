# Cue data retention schedule

**Draft, needs legal review.** Written from the code as of 2026-11-25 (branch `redesign-foundation`). Every period below names where the code applies it, so it can be re-checked when code changes. This is not legal advice; the owner's lawyer should confirm the periods, the legal bases and the wording before launch. The privacy policy (`frontend/components/tape/legal-content.tsx`, section "How long we keep it") summarises this page and must change with it.

## How deletion works

- **Deleting something** (a recording, show, edit, export, clip, sound) removes its database rows and its stored files at once (`services/recordingPurge.ts`, `services/export/exportStore.ts purgeExports`).
- **Deleting the account** (Settings > Privacy & data, `DELETE /api/user/profile`, `services/accountDeletion.ts`) removes everything the person owns at once: shows with their recordings and files, sessions they host with their chat and participant rows, setups (stream keys included), brands, templates, uploaded images and backgrounds, clips, edits and versions, exports, sounds and looks, unfinished uploads (aborted in storage), notifications, AI writing usage, usage counters and stream runs, webinar registration pages and their registrants, their seat in other people's sessions, and the account itself. Recording consent records are handled as described below.
- **Backups** keep a copy of deleted data until the backup itself ages out (see Backups). Restoring a backup must re-apply deletions made since it was taken.
- **Data export** (Settings > Privacy & data, `GET /api/user/export`, `services/accountExport.ts`) gives one JSON file with everything the account owns, recording consents and AI writing usage included. File links in it work for 7 days.

## Schedule

| Data | Kept for | Enforced by |
|---|---|---|
| Account (name, email, password hash, profile, settings) | Until the person deletes the account | `services/accountDeletion.ts` |
| Name-only guest accounts (made by a join link, no email, no password) | Deleted after **90 days unused** (no sign-in renewal, no session entered, no change), **only when nothing of theirs was recorded**. A guest who is in a recording stays as long as that recording, so the host's show keeps naming them. | Retention sweep every 6 h: `services/retention.ts`, rules in `utils/retention.ts` (check: `utils/__checks__/retention.check.ts`), started in `server.ts` |
| Recordings, tracks, transcripts, translations, chapters, clips, edits, exports, publishing copy | Until the owner deletes them or the account | Owner action; `services/recordingPurge.ts`, `services/accountDeletion.ts` |
| A name-only guest's tile photo (added in the green room, shown on their tile and the stream while the camera is off) | For the session only: cleared **24 hours** after it was added (`GUEST_PHOTO_HOURS`), sooner when the guest removes it, and with the guest account. Clearing it does not reset the account's 90-day clock. Signed-in people's photos are their account photo (Settings) and follow the account row. | Retention sweep every 6 h: `clearOldGuestPhotos` in `services/retention.ts`, rule `guestPhotoExpired` in `utils/retention.ts` (check: `utils/__checks__/tile-photo.check.ts`) |
| A guest's own tracks in a host's recording | As long as the host keeps the recording (the host owns it). The guest's account deletion does not remove them. | By design; see "Open decisions" |
| Automatic edit versions | Thinned as they age: all from the last hour, one per hour for a day, one per day for 30 days, one per week after, never more than 60 automatic ones. Named versions until deleted. | `utils/versionThin.ts`, `services/editVersions.ts` |
| Meeting transcripts (sessions of kind Meeting: each line's text, speaker name and user id, time from the start; who opted out; pauses) | Until the host deletes the meeting (Library > Meetings), the session, or the account. A guest's lines stay in the host's transcript when the guest deletes their account, like their tracks in a recording (see Gaps). Included in the host's data export. | `models/Meeting.ts`; `controllers/meetingController.ts deleteMeeting`, `controllers/sessionController.ts deleteSession`, `services/accountDeletion.ts`, `services/accountExport.ts` |
| Meeting audio (each person's mic, in 8-second windows, for the live transcript) | **Not stored.** Held in the browser's memory until sent, written to a private server temp folder only while the local transcription service reads it, and deleted when that call returns (success or not). Never uploaded to storage, never logged. Nothing is captured while the host has transcription paused, for a person who opted out, or with the mic off. | `frontend/lib/meeting/recorder.ts`, `services/meetingTranscribe.ts` (`finally` removes the folder) |
| Sessions (bookings), invitee emails, crew list, green-room device check results (camera on, mic on, headphones, upload speed) | Until the host deletes the session or the account | `controllers/sessionController.ts`, `services/accountDeletion.ts` |
| Webinar registrants (name, email, answers to the host's questions, consent time and wording, the visitor's time zone, unsubscribed, last opened the watch page) and the registration page settings | Registrants deleted **N days after the show** (host's setting, default **30**, 1 to 365; `retentionDays`), **unless the host exported the list** (CSV), then kept until the session or the account is deleted. Always deleted with the session and with the host's account. Included in the host's data export (watch-link nonce and hash left out). Watch links are stored only as a SHA-256 hash plus a nonce; the link itself is never stored. | Retention sweep every 6 h: `purgeOldRegistrants` in `services/webinarRetention.ts`, rule `registrantsDeleteAt` in `utils/webinarRules.ts` (check: `services/__checks__/webinar.check.ts`); `controllers/sessionController.ts deleteSession`, `services/accountDeletion.ts`, `services/accountExport.ts` |
| Studio chat messages and participant rows | Until the host's account is deleted (or the sender's account) | `services/accountDeletion.ts` (gap: deleting a single session leaves them; see "Gaps") |
| Live device reports and upload progress shown backstage | Not stored: relayed live to the host and producers only | `socket/handlers/stageHandlers.ts` |
| Private talks and push-to-talk state | Up to 6 hours in Redis, ended when either side leaves | `services/talkStore.ts` (`TALK_TTL_SECONDS`) |
| Recording consent records | See "Recording consent" below | `models/Consent.ts`, `services/recordingConsent.ts` |
| Hosted podcasts (show details, cover art, episode audio, chapters, transcripts) | Until the owner deletes the episode or podcast, or their account; the public feed stops answering at once | `services/podcast/podcastStore.ts` (`deleteEpisode`, `deletePodcast`, `deleteUserPodcasts` from `services/accountDeletion.ts`) |
| Podcast owner email | Until the owner changes it or deletes the podcast. Published only in the feed's `itunes:owner` and `podcast:locked` (the address Apple and Spotify send verification codes to), never in any other public answer | `models/Podcast.ts` |
| Podcast download rows (per counted download: episode, time, and a salted SHA-256 hash of the listener's IP address and user agent, cut to 32 hex characters; the address itself is never stored) | **30 days** (`PODCAST_STATS_DAYS`), then removed by the database; used only for the 24-hour dedupe and the 30-day downloads chart | TTL index, `models/Podcast.ts` (`PodcastDownload`); salt `PODCAST_STATS_SALT` (falls back to `JWT_SECRET`) |
| Podcast download totals (a number per episode, no listener data) | As long as the episode exists | `models/Podcast.ts` (`PodcastEpisode.downloads`) |
| In-app notifications | **90 days**, then removed by the database | TTL index, `models/Notification.ts` (`NOTIFICATION_TTL_SECONDS`) |
| Review comments (on a take or an edit, from the owner or from people with a review link) | As long as the take or edit they are on: deleted with the comment, the take, the show, the edit, or the owner's account. A comment a signed-in person wrote on someone else's work stays for that owner when the writer deletes their account, renamed "Former member" with the account id removed. | `services/review/reviewCleanup.ts` (called from `services/recordingPurge.ts`, `controllers/editController.ts deleteEdit`, `services/accountDeletion.ts`) |
| Reviewers without an account (review link) | Not an account: nothing is created. The name they type is stored **only on their comments** (same period as the comment). Their browser keeps a random key (localStorage) so they can delete their own comments; Cue stores only a hash of it, scoped to that link. No email, no IP address. Follows the name-only guest principle (name only, nothing to sign in with), without the guest account. | `models/Comment.ts` (`author.name`, `author.reviewerId`), `utils/reviewToken.ts`, frontend `lib/review/reviewer.ts` |
| Review links (token hash, sealed copy for the owner, access, expiry, opens count, members = signed-in people who opened it) | Until the owner revokes it or it expires, then deleted **30 days** later (comments made through it stay). Deleted at once with the take, the export, the edit, or the owner's account. | TTL index on `purgeAt`, `models/ShareLink.ts`; `utils/reviewToken.ts` (`DEAD_LINK_KEEP_DAYS`); `services/review/reviewCleanup.ts` |
| Workspace activity log (who did what and when: shows, takes, edits, exports, downloads, review links, resolved comments, members, setups, going live, approvals; the actor's account id, or the name a review-link reviewer typed; the thing's name and a short detail) | **1 year** after the entry's last change (a run of saves folds into one entry), then removed by the database. Deleted at once with the workspace. When an account is deleted its entries stay with the team, the account id removed, shown as "Deleted account". Included in the account export (entries the person made). | TTL index on `lastAt`, `models/Activity.ts`, `utils/activityRules.ts` (`ACTIVITY_TTL_SECONDS`); `services/activity.ts` (`forgetActivityOf`, `purgeActivityOf`, `activityForExport`), `services/workspaceCleanup.ts` |
| Approvals (who asked, who was asked, decisions and notes, history of rounds; a review-link reviewer's typed name and a hash of their browser key) | As long as the export or take they are about: deleted with the export, the take, the edit, the show, or the owner's account. When an account is deleted, its decisions stay in the history as "Former member" without the account id, and it leaves open approver lists. Included in the account export. | `models/Approval.ts`; `services/review/reviewCleanup.ts` (`purgeReviewOf`, `purgeLinksOfExports`, `forgetReviewOf`), `services/accountExport.ts` |
| Data export download links | **7 days** (signed links expire) | `services/accountExport.ts` (`LINK_SECONDS`) |
| Unfinished uploads of added files (resumable) | Aborted **7 days** after their last activity | Hourly `cleanupStaleUploads` in `services/r2Service.ts`, `services/multipartResume/resumable.ts` (`RESUME_DAYS`) |
| Unfinished take segment uploads | Aborted **1 day** after they started | same as above |
| Storage-side incomplete multipart uploads | Keep any R2 lifecycle rule at 8+ days (after the app's own cleanup) | R2 bucket settings (ops) |
| Server backup copy of each person in a take (LiveKit participant egress to `uploads/backup-copy/`, 720p; Creator plan and up, everyone when `USAGE_ENFORCE` is off) | Deleted **7 days** (`REC_BACKUP_KEEP_DAYS`) after that person's own recording fully arrived and was assembled without it. When it was used (their recording never arrived, or had holes) it is part of the take and is kept as long as the recording; deleting the recording deletes it. Recorded only for people on stage, who agreed to be recorded. | Date set in `services/backupCopy/apply.ts scheduleBackupDeletion`; deleted by the retention sweep every 6 h (`services/backupCopy/retention.ts`, rule `expiredKeys` in `services/backupCopy/plan.ts`, check `services/backupCopy/__checks__/backup-plan.check.ts`); with the recording via `services/recordingPurge.ts` |
| Recording parts waiting to upload in the browser | Deleted from the device once they reach Cue | `frontend/lib/recording/` (IndexedDB) |
| Server temp files (media processing) | About **1 hour** | `services/r2Service.ts cleanupOldTempFiles` |
| Waveform cache | **7 days** | TTL index, `models/WaveformChunk.ts` |
| Sign-in (refresh tokens) | Ends after **30 days** unused; removed by the database at expiry | `services/signInSession.ts`, TTL index `models/RefreshToken.ts` |
| Email verification link | **24 hours** | `controllers/authController.ts` |
| Password reset link | **1 hour** | `controllers/passwordController.ts` |
| AI writing usage (tokens, estimated cost per call) | Until the account is deleted (needed for the monthly plan cap) | `models/LlmUsage.ts`, `services/accountDeletion.ts` |
| Usage counters and stream runs | Until the account is deleted | `models/Usage.ts`, `services/accountDeletion.ts` |
| Contact form messages | Not stored by Cue: emailed to the contact inbox; kept as long as that mailbox keeps them | `controllers/contactController.ts` (ops: set a mailbox retention, suggested 180 days) |
| Test email outbox (development only, `EMAIL_MODE=outbox`) | Until the developer clears the folder; never used in production | `services/emailOutbox.ts` |
| Server logs | Written to standard output only; how long they are kept is the hosting provider's setting (suggested 30 days) | `utils/logger.ts` (ops) |
| Error reports (only when `SENTRY_DSN` is set) | Sentry's plan retention (90 days by default). Cookies, request bodies and auth headers are removed before sending; only the user id is kept. | `services/monitoring.ts` |
| Database backups (when `BACKUP_ENABLED`) | **30 days** (`BACKUP_KEEP_DAYS`), daily at 03:00 UTC, restore check weekly | `services/backup.ts`, `queues/backupQueue.ts` |

## Recording consent

Every person who is recorded agrees first, once per session (`utils/recordingConsent.ts`):

- **Guests** see "This show is recorded. By joining the stage you agree to be recorded and to *host*'s use of the recording." (plus the host's own terms link, if they set one in Settings > Privacy & data). Pressing Join in the green room records the agreement. A guest who has not agreed and is brought on stage stays backstage with the same line and a "Join the stage" button; the host sees "Waiting for Sam to agree to be recorded". A take does not start while anyone on stage has not agreed.
- **The host** agrees by starting a take in their own session (they accepted the Terms, which make them responsible for their guests' consent); the record is made at that moment.
- **What is stored** (`models/Consent.ts`): who (user id and name at the time), which session and its host, the exact text and its version, the host's terms link if any, the takes recorded while they were on stage, where they agreed (green room, stage prompt, take start), the time, and the country a CDN reported if one is in front of the server. **No IP address.**
- **Kept** as long as the host's account, because it is the host's evidence for recordings they own.
- **Guest deletes their account:** their records stay for the host, **anonymised** (user id and name removed, country dropped; session, text, version, time and takes kept).
- **Host deletes their account:** every consent record of their sessions is deleted (the recordings go with the account).
- **Export:** a person's export lists the agreements they gave and, for a host, a minimal log of who agreed in their sessions (name, text, version, time, takes).

## Meeting transcription notice

Meetings (`Session.kind = 'meeting'`) record nothing; they keep a text transcript only (`services/meetingLive.ts`).

- **Everyone is told before and during:** the join page and the green room say "Transcribing this meeting — no audio or video is saved"; in the room a notice card shows on arrival and a chip with the same words stays at the top for everyone the whole time. When the host pauses, the chip says "Transcription paused by the host" for everyone.
- **Each person can step out:** "Don't transcribe me" on the arrival card and a "Transcribed" switch in the bar. Their browser then sends nothing; the server also refuses any chunk from them, and drops words of theirs still waiting. Their tile and the transcript panel say "Not transcribed". They can turn it back on.
- **The host can pause and resume** for everyone; chunks that overlap a pause are refused whole.
- **No separate consent record** is made for meetings (unlike recordings): there is no recording to consent to, and the notice plus the opt-out are the control. Whether some places need explicit agreement for transcription (all-party consent states) is an open question below.

## Gaps (known, not yet built)

1. Deleting a single session does not delete its chat messages and participant rows; they go only with the account.
2. A guest who deletes their account still appears in hosts' recordings (tracks, transcript speaker names). This is the host's content; the policy says so, but a lawyer should confirm.
3. No automatic deletion of inactive *full* accounts (with email). Only name-only guests expire.
4. Log and mailbox retention depend on hosting and email settings, not code.

## Open decisions for the owner (and lawyer)

- Meeting transcripts: notice plus per-person opt-out, without a recorded agreement. Confirm this is enough where all-party consent applies to transcription, or add an agree step on joining a meeting.
- The 90-day period for unused name-only guests.
- Keeping anonymised consent records for the host after a guest deletes their account (vs deleting them).
- Treating the host's Record press as their consent (no separate prompt for the host).
- Whether to state a period for full-account inactivity.
