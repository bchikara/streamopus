# Cue data retention schedule

**DRAFT, for legal review. Not legal advice.** Reconciled from the code on 2026-11-27 (branch `merge-prep` plus the security fixes). It replaces the earlier per-feature rows that parallel work had added. Every row names where the code applies it, so it can be re-checked when the code changes; rows that do not match the code are listed under "Mismatches with the code". The privacy policy (`frontend/components/tape/legal-privacy.tsx`, section "How long we keep it") summarises this page and must change with it. Questions for the lawyer are in `docs/legal/OPEN_QUESTIONS.md`.

The check `backend/src/utils/__checks__/data-retention-doc.check.ts` fails when a model file in `backend/src/models/` is neither named here (as `models/<Name>.ts`) nor listed in that check as holding no personal data. Add a row when you add a model.

## How to read the table

- **Basis (draft):** the GDPR lawful basis we expect, for the lawyer to confirm. *Contract* = needed to give the account holder the service they signed up for (Art. 6(1)(b)). *Host's content* = data about guests, attendees or reviewers that Cue holds for the host; the host decides what happens to it and Cue acts for them (Cue likely a processor, the host the controller; see OPEN_QUESTIONS). *LI* = legitimate interests (Art. 6(1)(f)). *Consent* = Art. 6(1)(a).
- **Who sees it:** inside Cue's product. Cue staff with production access can technically read the database; that is not repeated per row.
- **Export:** included in the account's data export (`GET /api/user/export`, `services/accountExport.ts`, collections listed in `services/accountExportSections.ts`). The file is streamed one collection at a time; stored files carry signed links that work for 7 days; at most 50,000 rows per collection and 5 minutes overall, and anything cut is named under `limits` in the file (ask support for the rest). "No" rows are secrets, caches, transient state or data with no person in it.

## How deletion works

- **Deleting one thing** (a recording, show, edit, export, clip, sound, quote card) removes its rows and stored files at once (`services/recordingPurge.ts`, `services/quoteCardPurge.ts`, `services/export/exportStore.ts purgeExports`).
- **Deleting a session** removes its chat, participant rows, markers, everyone's personal scripts, polls and Q&A, whiteboards, meeting transcript, registration page with registrants and certificates, and stream health reports (`services/sessionPurge.ts`, from `controllers/sessionController.ts deleteSession`). Recordings made in it stay in their show.
- **Deleting a setup** removes the speaker notes of its slides unless another of the owner's setups or templates still shows that slide (`services/slideNotes.ts deleteNotesOfSetup`).
- **Deleting the account** (Settings > Privacy & data, `DELETE /api/user/profile`, `services/accountDeletion.ts`) removes what the person owns at once. Work they made inside someone else's team workspace passes to that team's owner instead (`services/workspaceCleanup.ts keepTeamWork`); a team they own passes to the longest-standing admin, else editor, else viewer, and is deleted only when nobody else is in it.
- **Backups** keep a copy of deleted data until the backup itself ages out (30 days). Restoring a backup must re-apply deletions made since it was taken.
- **Retention sweep**: every 6 hours (`services/retention.ts startRetentionSweeps`, started in `server.ts`) for name-only guests, guest tile photos, webinar registrants and backup copies. Other periods are database TTL indexes.

## 1. Accounts and sign-in

| Data | Purpose | Basis (draft) | Who sees it | Kept for | Deleted when / enforced by | Export |
|---|---|---|---|---|---|---|
| Account: name, email, password hash, profile photo, bio, social links, plan, settings, notification choices, the host's terms link for guests (`models/User.ts`) | Sign-in and running the account | Contract | The person; their name and photo to people they work or record with | Until the account is deleted | `services/accountDeletion.ts` | Yes (password hash and reset/verify tokens left out) |
| Onboarding answers (what you make, solo or with guests, answered/skipped dates) and activation dates (first take, first guest, first export, first live), on the account (`models/User.ts onboarding`, `activation`) | Tailor the first-run checklist; dates kept "for a later product-analytics integration" | Contract (checklist); LI (activation dates), see OPEN_QUESTIONS 8 | The person (checklist); not shown elsewhere | Until the account is deleted | `services/onboarding/activation.ts`; with the account | Yes (part of the profile) |
| Name-only guest accounts (join link, no email or password) (`models/User.ts provider 'guest'`) | Let a guest rejoin and be named in the host's session | Host's content / LI | The host and people in the session | Deleted after **90 days unused**, unless something of theirs was recorded; then as long as that recording | Sweep: `services/retention.ts sweepInactiveGuests`, rules `utils/retention.ts GUEST_INACTIVE_DAYS` (check `utils/__checks__/retention.check.ts`) | Not reachable (no sign-in to ask with) |
| A guest's tile photo (green room; shown on their tile and the stream while the camera is off) | Show the guest on the stage | Consent (they add it) | People in the session and stream viewers | **24 hours** after it was added (`GUEST_PHOTO_HOURS`), sooner when removed, and with the guest account | Sweep: `clearOldGuestPhotos` in `services/retention.ts`, rule `guestPhotoExpired` (check `utils/__checks__/tile-photo.check.ts`) | No (gone within a day) |
| Sign-ins (refresh tokens, stored as a hash) (`models/RefreshToken.ts`) | Keep the person signed in | Contract | Nobody | **30 days** unused; at once on sign-out everywhere, password reset or account deletion | TTL index; `services/signInSession.ts REFRESH_MS`; `services/accountDeletion.ts` | No (secret) |
| Email verification and password reset links (on the account row) | Account security | Contract | Nobody | Verification **24 h**, reset **1 h** | `controllers/authController.ts EMAIL_VERIFICATION_TTL`, `controllers/passwordController.ts` | No (secret) |
| Usage counters, stream runs, AI writing usage (tokens and estimated cost per call; no text) (`models/Usage.ts`, `models/LlmUsage.ts`) | Plan limits and the monthly AI cap | Contract | The person (usage page) | Until the account is deleted | `services/accountDeletion.ts` | Yes |
| In-app notifications and their email choices (`models/Notification.ts`) | Tell the person something happened | Contract | The person | **90 days** | TTL index `NOTIFICATION_TTL_SECONDS`; with the account | Yes |

## 2. Studio, sessions and live

| Data | Purpose | Basis (draft) | Who sees it | Kept for | Deleted when / enforced by | Export |
|---|---|---|---|---|---|---|
| Sessions (bookings): title, schedule, invitee emails, crew list with roles, stage list, green-room check results (camera on, mic on, headphones, upload speed) (`models/Session.ts`) | Run and schedule the session, send invites | Contract (host); host's content (invitees) | Host, producers; each person sees their own check | Until the host deletes the session or the account | `controllers/sessionController.ts deleteSession`; `services/accountDeletion.ts` (also removes the person from other hosts' crew and stage lists) | Yes (host) |
| Participant rows: name, email, role, sources, device info including the browser's user agent (`models/Participant.ts`) | Who was in the room, with which devices | Host's content / LI | Host | Until the host deletes the session, or the host's or the person's account is deleted | `services/sessionPurge.ts`, `services/accountDeletion.ts` | Yes (their own rows, and every row in the sessions they host) |
| Studio chat (`models/ChatMessage.ts`) | Chat in the studio | Host's content | People in the session | Until the host deletes the session, or the host's or the sender's account is deleted | `services/sessionPurge.ts`, `services/accountDeletion.ts` | Yes (messages the person sent) |
| Studio chat link previews (title, picture of a link someone pasted; fetched by Cue's server) | Show a preview card in chat | LI | People in the session | **24 hours** in Redis | `services/linkPreviewService.ts CACHE_TTL` | No (cache) |
| Markers pressed during a take (`models/Marker.ts`) | Flag moments for clips | Contract | Host, producers | With the recording, the session, or the host's or presser's account | `services/recordingPurge.ts`, `services/sessionPurge.ts`, `services/accountDeletion.ts` | Yes (theirs, and all in the sessions they host) |
| Personal session scripts and teleprompter text (`models/UserSessionScript.ts`) | The person's own notes for a session | Contract | The person | Until the session or the account is deleted | `services/sessionPurge.ts`, `services/accountDeletion.ts` | Yes |
| Polls and Q&A: questions, answers, votes, upvotes, and the display names of voters and askers (`models/Interaction.ts`; live copy in Redis) | Run polls and Q&A, let the host export results | Host's content | People in the session (anonymous questions hide the name from viewers, not from the host's export) | Redis **2 days**; saved copy until the session or the host's account is deleted | `services/interactStore.ts TTL_SECONDS, deleteInteract`; `services/sessionPurge.ts`, `services/accountDeletion.ts` | Yes (saved copy, sessions they host; CSV per session too) |
| Whiteboard pages, each item tagged with its drawer's user id (`models/Whiteboard.ts`; live copy in Redis) | Draw together; view and download afterwards | Host's content | People in the session; host in the Library | Redis **2 days**; saved copy until the session or the host's account is deleted | `services/whiteboardStore.ts TTL_SECONDS, deleteBoards`; `services/sessionPurge.ts`, `services/accountDeletion.ts` | Yes (saved copy, sessions they host; PNG/PDF in the Library too) |
| Speaker notes for slides (`models/SlideNote.ts`) | Presenter view | Contract | Host and presenters | Until the setup showing the slide is deleted (kept while another setup or template still shows it), or the account | `services/slideNotes.ts deleteNotesOfSetup, deleteNotesOfUser`; `services/accountDeletion.ts` | Yes |
| Stream health reports: per run, destinations (platform, server host name, format), reconnects, failures, worst moments; no stream keys or addresses (`models/StreamReport.ts`) | Show how a live stream went | Contract | Host | Until the host deletes the session or the account | Written by `services/streamHealth/monitor.ts`; deleted by `services/sessionPurge.ts`, `services/accountDeletion.ts` | Yes (host) |
| Setups (destinations, stream keys encrypted), brands, templates, edit templates, caption styles, clip presets, looks (`models/Setup.ts`, `models/Brand.ts`, `models/Template.ts`) | Go-live kits and the person's styles | Contract | The person and their team | Until the account is deleted (team copies pass to the team owner) | `services/accountDeletion.ts`, `services/workspaceCleanup.ts` | Yes (stream keys left out; looks without the stored colour cube) |
| Breakout rooms, private talks, push-to-talk, next scene, teleprompter position (Redis) | Live studio state | Contract | People in the session | Breakouts **12 h**; talk, talkback, prompter and next scene **6 h** | `services/breakouts.ts`, `services/talkStore.ts TALK_TTL_SECONDS`, `services/talkback.ts`, `services/prompterStore.ts`, `services/nextSceneStore.ts` | No (transient) |
| Live device reports and upload progress shown backstage | Help the host run the show | LI | Host and producers | Not stored (relayed live) | `socket/handlers/stageHandlers.ts` | No |

## 3. Recordings, editing and AI processing

| Data | Purpose | Basis (draft) | Who sees it | Kept for | Deleted when / enforced by | Export |
|---|---|---|---|---|---|---|
| Recordings, tracks, transcripts, translations, chapters, clips, edits, exports, titles and descriptions, waveform and shot data, cleaned sound, steadied footage (`models/Project.ts`, `models/Track.ts`, `models/Transcript.ts`, `models/Chapter.ts`, `models/Clip.ts`, `models/MetadataDraft.ts`, `models/TrackPeaks.ts`, `models/TrackShots.ts`, `models/CleanSound.ts`, `models/Chunk.ts`, `models/Multitrack.ts`, `models/MediaFolder.ts`) | The service itself | Contract (owner); host's content (guests in them) | Owner and their team; review-link holders | Until the owner deletes them or the account | `services/recordingPurge.ts`, `services/accountDeletion.ts` | Recordings (multitrack details included), tracks (with links), transcripts, clips, chapters, copy, edits, exports, bins yes; peaks, shots and cleaned sound no (derived from the tracks) |
| A guest's own tracks and transcript lines in a host's recording | Part of the host's recording | Host's content | Host and team | As long as the host keeps the recording; the guest's account deletion does not remove them | By design (OPEN_QUESTIONS 3) | Host's export only |
| Automatic edit versions (`models/EditVersion.ts`) | Undo history | Contract | Owner | All from the last hour, one per hour for a day, one per day for 30 days, one per week after, at most 60 automatic; named versions until deleted | `utils/versionThin.ts`, `services/editVersions.ts` | Yes |
| Face positions for Auto-frame faces and Keep in frame: boxes (centre, width, height) and motion a few times a second, no face images, no identity, no template comparable across videos (`models/FootageJob.ts samples`, `Clip.autoFrame`) | Crop vertical clips around the person | Contract (owner); host's content (guests). Biometric status: OPEN_QUESTIONS 1 | Owner (as a crop) | With the clip or the recording | `services/recordingPurge.ts`; detector `services/clipAutoFrame/sampler.ts` (YuNet face detector, or a skin-colour fallback), `services/footage/subject.ts` | No |
| Thumbnail frame scoring: share of skin-coloured pixels as a "face in view" proxy, not a face detector; nothing stored per face | Pick thumbnail frames | Contract | Owner | Not stored beyond the chosen thumbnail | `utils/thumbScore.ts`, `services/thumbnails/` | No |
| Clip sound and picture signals: moments of laughter, loudness, motion, how many people are in view (count only) (`models/TakeAvSignals.ts`) | Find clip-worthy moments | Contract | Owner (as suggestions) | With the recording; remade when a file changes | `services/recordingPurge.ts`, `services/avSignals/takeSignals.ts` | No |
| Quote cards: the line, the speaker's name, the show name, a PNG and optional short video; the PNG may include the speaker's profile photo (`models/QuoteCard.ts`) | Shareable quote images | Contract (owner); host's content (speaker) | Owner | Until the owner deletes the card, the recording or the account; PNG and video files in R2 with it. Cards on team work pass to the team owner | `services/quoteCardPurge.ts` (from `controllers/quoteCardController.ts deleteQuoteCard`, `services/recordingPurge.ts`, `services/accountDeletion.ts`), `services/workspaceCleanup.ts` | Yes (with links) |
| Asset library: uploaded pictures, videos, sounds, slides, backgrounds, with names and tags (`models/Asset.ts`, `models/Background.ts`, `models/SoundFile.ts`, `models/LookFile.ts`) | Reuse files across scenes and edits | Contract | Owner (team when shared later) | Until the owner deletes them or the account | `services/accountDeletion.ts` | Yes (files with links; looks without the stored colour cube) |
| Server backup copy of each person in a take (LiveKit participant egress, 720p; Creator plan and up, everyone when `USAGE_ENFORCE` is off) | Recover a take when a person's own upload fails | Contract (owner); host's content (guests, who agreed to be recorded) | Owner, only when used | **7 days** (`REC_BACKUP_KEEP_DAYS`) after that person's own recording fully arrived; when used, as long as the recording | `services/backupCopy/apply.ts scheduleBackupDeletion`, sweep `services/backupCopy/retention.ts`, rule `services/backupCopy/plan.ts expiredKeys` (check `services/backupCopy/__checks__/backup-plan.check.ts`) | Yes when used (as a track) |
| Recording parts waiting to upload in the browser (IndexedDB) | Survive a dropped connection | Contract | The person's device | Deleted from the device once they reach Cue | `frontend/lib/recording/` | No |
| Unfinished uploads (`models/MultipartUpload.ts`) | Resume uploads | Contract | Owner | Added files **7 days** after last activity; take segments **1 day** after start; R2 lifecycle 8+ days | Hourly `cleanupStaleUploads` in `services/r2Service.ts`, `services/multipartResume/resumable.ts RESUME_DAYS`; with the account | No |
| "From your phone" links: token hash, show, expiry (`models/PhoneUpload.ts`) | Let a phone add files to one show | Contract | Owner | Link works **30 minutes**; row deleted **1 day** after expiry | TTL index; `services/phoneUpload.ts`; with the account (`services/accountDeletion.ts`) | No |
| Imports from a link: the URL, its host, file name, progress (`models/UrlImport.ts`) | Download a file the owner pointed to | Contract | Owner | **7 days**; the recording it made stays | TTL index; with the account (`services/accountDeletion.ts`) | No |
| Processing jobs and waveform cache (`models/ProcessingJob.ts`, `models/WaveformChunk.ts`) | Media processing | Contract | Nobody | Waveform cache **7 days**; server temp files about **1 hour**; job rows with their recording | TTL index; `services/r2Service.ts cleanupOldTempFiles`; `services/recordingPurge.ts` | No |

## 4. Meetings

| Data | Purpose | Basis (draft) | Who sees it | Kept for | Deleted when / enforced by | Export |
|---|---|---|---|---|---|---|
| Meeting transcript: each line's text, speaker name and user id, time from the start; who opted out; pauses (`models/Meeting.ts`) | Notes of the meeting for the host | Host's content; transcription consent: OPEN_QUESTIONS 2 | Everyone in the meeting while live; the host afterwards | Until the host deletes the meeting, the session, or the account. A guest's lines stay when the guest deletes their account | `controllers/meetingController.ts deleteMeeting`, `deleteSession`, `services/accountDeletion.ts` | Yes (host) |
| Meeting audio (each mic in 8-second windows) | Write the live transcript | Same as above | Nobody | **Not stored**: browser memory, then a private server temp folder only while the local transcription service reads it, deleted when the call returns. Nothing captured while paused, opted out or muted | `frontend/lib/meeting/recorder.ts`, `services/meetingTranscribe.ts` (`finally` removes the folder) | No |

## 5. Webinars

| Data | Purpose | Basis (draft) | Who sees it | Kept for | Deleted when / enforced by | Export |
|---|---|---|---|---|---|---|
| Registration page settings (`models/Webinar.ts`) | The host's registration page | Contract | Host; public page | With the session or account | `services/webinarService.ts deleteWebinarsOf` | Yes |
| Registrants: name, email, answers, consent time and wording, time zone, unsubscribed, last opened the watch page; watch link stored only as SHA-256 plus nonce (`models/Registrant.ts`) | Confirmation, reminders, live and replay emails, watch page | Consent for the emails (recorded); host's content | Host (list and CSV) | **N days after the show** (host's setting, default **30**, 1 to 365), unless the host exported the list, then until the session or account is deleted | Sweep: `purgeOldRegistrants` in `services/webinarRetention.ts`, rule `registrantsDeleteAt` in `utils/webinarRules.ts` (check `services/__checks__/webinar.check.ts`) | Yes (host; nonce and hash left out) |
| Watch time for certificates: seconds watched live and on replay, last heartbeat; no IP, device or per-beat log (`Registrant.watch`) | Decide attendance | Host's content / LI. Not mentioned in the registration consent text (mismatch M7) | Host (attendance CSV) | On the registrant row: deleted with it | `services/certificateService.ts recordBeat` | Yes (host) |
| Attendance certificates: code, attendee name, event title, date, minutes, issuer; no email (`models/Certificate.ts`) | Proof of attendance, public check at `/certificate/<code>` | Host's content / LI (OPEN_QUESTIONS 4) | Anyone with the code; host | **Kept after the registrant is purged**; deleted with the session or the host's account; host can revoke | `services/webinarService.ts deleteWebinarsOf`, `services/accountDeletion.ts` | Yes (host) |

## 6. Podcasts

| Data | Purpose | Basis (draft) | Who sees it | Kept for | Deleted when / enforced by | Export |
|---|---|---|---|---|---|---|
| Hosted podcasts: show details, owner email, cover, episodes, chapters, transcripts (`models/Podcast.ts`) | Publish the podcast feed | Contract | Public (feed). Owner email only in `itunes:owner` and `podcast:locked` | Until the owner deletes the episode, the podcast or the account; the feed stops at once | `services/podcast/podcastStore.ts deleteEpisode, deletePodcast, deleteUserPodcasts` | Yes (cover and transcript files with links) |
| Download rows: episode, time, salted SHA-256 of listener IP + user agent cut to 32 hex characters; the address is never stored (`PodcastDownload`) | 24-hour dedupe and the 30-day chart | LI | Owner (totals and chart only) | **30 days** (`PODCAST_STATS_DAYS`, minimum 2) | TTL index; salt `PODCAST_STATS_SALT` (falls back to `JWT_SECRET`) | No (no listener identity) |
| Download totals (a number per episode) | Stats | LI | Owner | As long as the episode | `PodcastEpisode.downloads` | No |

## 7. Collaboration

| Data | Purpose | Basis (draft) | Who sees it | Kept for | Deleted when / enforced by | Export |
|---|---|---|---|---|---|---|
| Workspaces: name, members (account id, role, joined date), settings (`models/Workspace.ts`) | Teams | Contract | Members | Until deleted; a member's account deletion removes them; an owner's passes the team on | `services/workspaceCleanup.ts releaseWorkspaces` | Yes (each team they belong to: name, their role, joined date) |
| Workspace invites: email, role, inviter, token hash (`WorkspaceInvite`) | Invite by email | LI (inviter's request) | Owners and admins | Invite works **7 days** (`INVITE_TTL_MS`); row deleted **30 days after expiry** | TTL index on `expiresAt`; with the inviter's account | No |
| Workspace activity log: who did what and when, actor id or a reviewer's typed name, the thing's name (`models/Activity.ts`) | Team audit trail | LI | Members (invite addresses only to owners and admins) | **1 year** after the entry's last change; at once with the workspace; on account deletion kept as "Deleted account" | TTL index on `lastAt`, `utils/activityRules.ts ACTIVITY_TTL_SECONDS`; `services/activity.ts forgetActivityOf, purgeActivityOf` | Yes (entries they made) |
| Review comments, on a take, edit or export (`models/Comment.ts`) | Feedback | Contract (owner); host's content (reviewers) | Owner, team, link holders | As long as what they are on; a signed-in writer's account deletion leaves them as "Former member" | `services/review/reviewCleanup.ts` | Yes |
| Reviewers without an account: the typed name on their comments only; a hash of a random browser key scoped to that link; no email, no IP | Let them edit or delete their own comments | Host's content | Same as comments | Same as the comment | `models/Comment.ts author`, `utils/reviewToken.ts`, frontend `lib/review/reviewer.ts` | Owner's export (key hash left out) |
| Review links: token hash, sealed copy, access, expiry, opens, members (`models/ShareLink.ts`) | Share for review | Contract | Owner | Until revoked or expired, then **30 days**; at once with the take, export, edit or account | TTL index on `purgeAt`, `utils/reviewToken.ts DEAD_LINK_KEEP_DAYS` | Yes (secrets left out) |
| Approvals: requester, approvers, decisions, notes, history, a reviewer's typed name and key hash (`models/Approval.ts`) | Sign-off before download | Contract / LI | Owner, team, the approvers | With the export or take; on account deletion kept as "Former member" | `services/review/reviewCleanup.ts` | Yes |

## 8. Consent records, support and operations

| Data | Purpose | Basis (draft) | Who sees it | Kept for | Deleted when / enforced by | Export |
|---|---|---|---|---|---|---|
| Recording consent records (`models/Consent.ts`): see "Recording consent" below | The host's evidence that people agreed | LI (host's and Cue's record) | Host (minimal log), the person | **As long as the host's account**; anonymised when the guest deletes their account | `services/recordingConsent.ts forgetConsentsOf` | Yes (given and, for hosts, received) |
| Support threads: messages, reply address, diagnostics the person chose to attach (page, role, browser, OS, device, screen, language, check results) (`models/SupportThread.ts`) | Answer support requests | LI / contract | The person; Cue support | **180 days** after the last message, or at once with the account | TTL index `SUPPORT_RETENTION_SECONDS`; `services/accountDeletion.ts` | Yes (team-side email timing left out) |
| Contact form messages | Answer enquiries | LI | Cue team | Not stored by Cue; kept as long as the mailbox keeps them (suggested 180 days) | `controllers/contactController.ts` (ops) | No |
| Data export download links | Access request | Legal obligation | The person | **7 days** | `services/accountExport.ts LINK_SECONDS` | n/a |
| Server logs (IP, browser type) | Security and debugging | LI | Cue team | Hosting provider setting (suggested 30 days) | `utils/logger.ts` (ops) | No |
| Error reports (only when `SENTRY_DSN` is set): user id, no cookies, bodies or auth headers | Fix errors | LI | Cue team | Sentry plan retention (90 days by default) | `services/monitoring.ts` | No |
| Database backups (when `BACKUP_ENABLED`) | Disaster recovery | LI | Cue team | **30 days** (`BACKUP_KEEP_DAYS`), daily 03:00 UTC | `services/backup.ts`, `queues/backupQueue.ts` | No |
| Test email outbox (development only) | Tests | n/a | Developers | Until cleared; never in production | `services/emailOutbox.ts` | No |

## Recording consent

Every person who is recorded agrees first, once per session (`backend/src/utils/recordingConsent.ts`):

- **Guests** see "This show is recorded. By joining the stage you agree to be recorded and to *host*'s use of the recording." plus the host's terms link if they set one (Settings > Privacy & data). Pressing Join in the green room records the agreement. A guest brought on stage without agreeing stays backstage with the same line and "Join the stage"; the host sees "Waiting for Sam to agree to be recorded". A take does not start while anyone on stage has not agreed.
- **The host** agrees by starting a take in their own session (owner decision); the record ("Host started a recording in their own session.") is made at that moment.
- **Producers** are off camera and their push-to-talk is never recorded, so they give no recording consent.
- **Stored:** user id and name at the time, session and host, exact text and version, the host's terms link, takes recorded while on stage, where they agreed (green room, stage prompt, take start), time, and the country a CDN reported if any. **No IP address.**
- **Kept** as long as the host's account (owner decision). **Guest deletes their account:** records stay for the host, anonymised (user id, name and country removed). **Host deletes their account:** every record of their sessions is deleted.

## Meeting transcription notice

Meetings (`Session.kind = 'meeting'`) keep text only (`services/meetingLive.ts`). The join page, the green room, an arrival card and a chip that stays at the top all say "Transcribing this meeting — no audio or video is saved"; paused shows "Transcription paused by the host". Each person can switch off their own transcription ("Don't transcribe me", "Transcribed" switch); the server also refuses their chunks. No separate consent record is made (OPEN_QUESTIONS 2).

## Mismatches with the code (found 2026-11-27)

Policy text was written to match the code as it is; these are places where the code or the wording should change (open ones are for the lawyer and owner):

- **M1 to M6 resolved 2026-11-27** in code: quote cards (and their files) go with the recording and the account; support threads with the account and in the export; stream reports, chat, participant rows, markers and scripts with the session; slide notes with their setup and the account; the export now covers every collection above. Checks: `backend/src/services/__checks__/data-deletion.check.ts`, `account-export.check.ts`. The privacy policy's export line was updated to match.
- **M7 Webinar consent wording** (`services/webinarService.ts CONSENT_TEXT`) does not mention watch-time tracking or certificates, which the registration page leads to.
- **M8 Studio join page** says nothing about recording for a recorded show; the consent line first appears in the green room. Fine for consent (it is before recording), but meetings say it on the join page and shows do not.

## Gaps (known, not yet built)

1. No automatic deletion of inactive full accounts (with email); only name-only guests expire.
2. Log and mailbox retention depend on hosting and email settings, not code.
