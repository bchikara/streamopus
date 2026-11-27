#!/usr/bin/env node
// Runs every __checks__ file in the repo (the project's unit-level checks) and
// prints one line per check. Exit code 1 if any fails.
//
//   node scripts/run-checks.mjs            checks that need nothing running
//   node scripts/run-checks.mjs --services also the ones needing Mongo + Redis
//   node scripts/run-checks.mjs --r2       also the ones that upload to R2
//                                          (need Mongo, Redis and R2 keys).
//                                          audio-only-take and edit-export call the
//                                          dev API, so it must be running;
//                                          take-assembly passes either way.
//   node scripts/run-checks.mjs --only=db  only the Mongo + Redis ones
//   node scripts/run-checks.mjs --only=r2  only the R2 ones (CI runs these
//                                          against MinIO and the API it boots)
//
// A new check file must be listed here, or this script fails loudly so a check
// can never silently stop running.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STRIP = ['--experimental-strip-types', '--no-warnings'];

/** cwd, command, args, and what it needs running: 'db' (Mongo + Redis) or 'r2' (also R2 keys). */
const CHECKS = [
  ['frontend', 'node', ['components/tape/library/__checks__/chapterText.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/nav/__checks__/old-routes.check.mjs']],
  ['frontend', 'node', ['lib/a11y/__checks__/icon-buttons.check.mjs']],
  ['frontend', 'node', ['lib/a11y/__checks__/contrast.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/social/__checks__/post-status.check.mjs']],
  ['frontend', 'node', [...STRIP, 'components/studio/guest/__checks__/viewer-feed.check.mjs']],
  ['frontend', 'node', ['hooks/__checks__/local-devices.check.mjs']],
  ['frontend', 'node', ['hooks/__checks__/voice-follow.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/clips/__checks__/adjust.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/clips/__checks__/follow.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/clips/__checks__/moments.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/clips/__checks__/clip-captions.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/captions.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/caption-files.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/compose.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/motion.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/titles.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/doc.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/exports.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/edit-library.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/export-options.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/clean-sound.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/text.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/text-edit.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/turn-move.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/angle-sync.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/transcript-helpers.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/sources.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/smart-tools.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/retakes.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/transitions.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/follow.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/angles.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/sounds.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/clip-audio.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/clip-copy.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/jl-cut.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/picture.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/background.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/looks.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/duck.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/versions.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/version-compare.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/voiceover.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/speed.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/timeline-workflow.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/chapter-export.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/trim.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/voice-fx.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/voice-repair.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/mix.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/meter.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/volume-keys.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/images.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/keyframes.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/tile-keys.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/steady-reframe.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/templates.check.mjs']],
  ['frontend', 'node', ['lib/recording/__checks__/segmented-take.check.mjs']],
  ['frontend', 'node', ['lib/recording/__checks__/take-journal.check.mjs']],
  ['frontend', 'node', ['lib/recording/__checks__/offline-upload.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/recording/__checks__/take-origin.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/recording/__checks__/take-trigger.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/recording/__checks__/take-pauses.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/recording/__checks__/upload-progress.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/recording/__checks__/quality-budget.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/upload/__checks__/upload-resume.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/qr/__checks__/qr-encode.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/phone-upload-token.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/auth-rules.check.ts']],
  ['backend', 'npx', ['tsx', 'src/controllers/__checks__/auth-enumeration.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/identity-rules.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/google-nonce.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/return-path.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/invite-legacy.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/auth/__checks__/safe-redirect.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/services/urlImport/__checks__/ssrf-guard.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/urlImport/__checks__/url-classify.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/urlImport/__checks__/cloud-import.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/media/__checks__/import-tags.check.ts']],
  ['frontend', 'node', ['lib/stage/__checks__/brand.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/layout.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/people.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/scene.check.mjs']],
  ['frontend', 'node', ['lib/stage/__checks__/templates.check.mjs']],
  ['frontend', 'node', ['lib/stage/__checks__/vertical.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/show.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/motion.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/handles.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/carousel.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/annotation.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/whiteboard.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/playback.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/video/__checks__/camera-effects.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/media/__checks__/audio-clock.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/audio/__checks__/live-duck.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/audio/__checks__/fades.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/audio/__checks__/pad-keys.check.mjs']],
  ['frontend', 'node', ['lib/audio/__checks__/studio-perf.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/green-room.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/routing.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/role-menu.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/identity-guard.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/socket-rejoin.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/live-state.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/join-mode.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/scene-visibility.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/cue-cards.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/consent.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/prompter-sync.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/tile-photo.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/attendee-controls.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/mobile/__checks__/mobile-helpers.check.mjs']],
  ['frontend', 'node', ['lib/mobile/__checks__/phone-layout.check.mjs']],
  ['backend', 'node', ['src/services/__checks__/take-stitch.check.mjs']],
  ['backend', 'node', ['src/services/__checks__/take-stitch-4k60.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/take-gaps.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/backupCopy/__checks__/backup-plan.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/backupCopy/__checks__/backup-egress.check.ts']],
  ['backend', 'node', ['src/services/__checks__/clip-render.check.mjs']],
  ['backend', 'node', ['src/services/__checks__/clip-formats-render.check.mjs']],
  ['backend', 'node', ['src/services/__checks__/clip-follow-render.check.mjs']],
  ['backend', 'node', ['src/services/__checks__/clip-captions-render.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/clip-captions.check.ts']],
  ['backend', 'node', ['src/services/__checks__/clip-extras-render.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/clip-extras.check.ts']],
  ['backend', 'node', ['src/services/__checks__/audiogram-render.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/quote-score.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/quote-text.check.ts']],
  ['backend', 'node', ['src/services/__checks__/quote-render.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/audiogram.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/clip-follow.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/auto-frame.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/clipAutoFrame/__checks__/auto-frame-render.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/clips/__checks__/auto-frame.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/platform-formats.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/social/__checks__/social-oauth.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/social/__checks__/youtube-upload.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/social/__checks__/tiktok-publish.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/social/__checks__/social-rules.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/viewers/__checks__/live-viewers.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/viewer-recap.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/services/social/__checks__/meta-publish.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/social/__checks__/linkedin-publish.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/social/__checks__/x-publish.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/show-state.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/alert-rules.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/alerts/__checks__/alert-queue.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/stage/__checks__/alerts.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/overlay-link.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/presenter-annotate.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/whiteboard.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/media-playback.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/session-visibility.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/producer-seat.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/role-change.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/producer-control.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/rehearsal.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/attendee-controls.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/take-pauses.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/cue-cards.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/polls.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/questions.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/interact-csv.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/interact.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/prompter-share.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/seat-handoff.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/stage-view.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/next-scene.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/live-view.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/studio-talks.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/program-on-air.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/clip-adjust.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/setup-assets.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/clip-detection.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/clip-av-score.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/avSignals/__checks__/av-signals.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/chapters.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/clip-marks.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/edit-library.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-crossfade.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/podcast-chapters.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-clip-audio.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-copy-gap-jl.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-layout.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-overlays.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-motion.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-plan.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-picture.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-background.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-looks.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-grade.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-tile-keys.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-sources.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-transitions.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-voiceover.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-speed.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-steady-reframe.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-speed-render.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-audio-tools.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-mix.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-repair.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-stills.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-multicam.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/keyframes.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/media/__checks__/still.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/thumb-text.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/thumbnails/__checks__/thumb-frames.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/thumbnails/__checks__/thumb-render.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/clip-time.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-range.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-subtitles.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-timeline.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-4k.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-options-render.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-codecs.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-codecs-render.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/mediaBin/__checks__/media-bin-rules.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/edit/__checks__/media-bin.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/services/assets/__checks__/asset-rules.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/assets/__checks__/asset-library.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/edit-transitions.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/cleanSound/__checks__/clean-chain.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/cleanSound/__checks__/studio-chain.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/media/__checks__/media-preview.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/multipartResume/__checks__/resumable-uploads.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/multitrack/__checks__/multitrack-sync.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/multitrack/__checks__/angle-sync.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/export/__checks__/export-cam-offsets.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/support/__checks__/support-rules.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/support/__checks__/support-context.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/services/multitrack/__checks__/multitrack-ffmpeg.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/caption-schema.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/onboarding/__checks__/onboarding-rules.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/onboarding/__checks__/onboarding.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/meeting-stitch.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/meeting-rules.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/meeting/__checks__/meeting-capture.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/meeting/__checks__/meeting-files.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/meeting-notes.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/meeting-notes-ai.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/meeting-share-access.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/meeting/__checks__/meeting-notes-md.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/meeting-assistant.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/meeting-assistant-ai.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/meeting/__checks__/assistant-view.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/cleanup-detect.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/retake-find.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/speaker-names.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/shot-detect.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/doc-hash.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/edit-schema.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/peaks.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/edit-sounds.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/title-schema.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/edit-template.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/sound-files.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/transcribe-long.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/llm/__checks__/llm-client.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/repurpose/__checks__/repurpose.check.ts']],
  ['frontend', 'node', [...STRIP, 'components/tape/library/repurpose/__checks__/repurpose-text.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/services/momentScore/__checks__/moment-scoring.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/aiProviders/__checks__/ai-provider-config.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/aiProviders/__checks__/ai-transcribers.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/aiProviders/__checks__/ai-translate-tts.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/billing/__checks__/stripe-signature.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/billing/__checks__/billing-rules.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/billing/__checks__/billing-webhook.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/billing/__checks__/billing-api.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/invite-ics.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/email-outbox.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/email/__checks__/emails.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/webinar.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/certificates.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/guest-live-view.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/recording-consent.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/retention.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/tile-photo.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/workspace-roles.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/workspace-invite.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/workspace-scope.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/approval-rules.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/activity-rules.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/review-token.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/mentions.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/review-anchor.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/review/__checks__/review-access.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/review/__checks__/comment-anchors.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/services/podcast/__checks__/podcast-feed.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/podcast/__checks__/podcast-schedule.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/podcast/__checks__/podcast-downloads.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/podcast/__checks__/podcast-cover.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/streamHealth/__checks__/stream-status.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/streamHealth/__checks__/stream-alerts.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/stream-health.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/breakouts.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/breakout-token.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/breakouts.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/egress-encoding.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/live-status-store.check.mjs']],
  ['frontend', 'node', [...STRIP, 'lib/studio/__checks__/participants-store.check.mjs']],
  ['frontend', 'node', [...STRIP, 'components/tape/setups/__checks__/platform-limits.check.mjs']],
  ['frontend', 'node', ['lib/notifications/__checks__/settings-kinds.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/upload-notice.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/security-review.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/data-retention-doc.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/security-followups.check.ts']],
  ['backend', 'npx', ['tsx', 'src/utils/__checks__/socket-security.check.ts']],
  ['frontend', 'node', ['lib/text/__checks__/html-sinks.check.mjs']],
  ['scripts', 'node', ['load/__checks__/stats.check.mjs']],
  ['scripts', 'node', ['load/__checks__/guard.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/services/health/__checks__/health-aggregate.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/monitoring/__checks__/sentry-scrub.check.ts']],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/backup-collections.check.ts']],
  ['frontend', 'node', [...STRIP, 'lib/monitoring/__checks__/scrub.check.mjs']],
  ['backend', 'npx', ['tsx', 'src/controllers/__checks__/clip-render-enqueue.check.ts'], 'db'],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/notifications.check.ts'], 'db'],
  ['backend', 'npx', ['tsx', 'src/services/support/__checks__/support-threads.check.ts'], 'db'],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/consent-records.check.ts'], 'db'],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/data-deletion.check.ts'], 'db'],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/account-export.check.ts'], 'db'],
  ['backend', 'npx', ['tsx', 'src/services/mediaBin/__checks__/media-bin-folders.check.ts'], 'db'],
  ['backend', 'npx', ['tsx', 'src/services/__checks__/workspace-access.check.ts'], 'db'],
  ['backend', 'npx', ['tsx', 'src/services/approvals/__checks__/approvals-db.check.ts'], 'db'],
  ['backend', 'npx', ['tsx', 'src/queues/__checks__/audio-only-take.check.ts'], 'r2'],
  ['backend', 'npx', ['tsx', 'src/queues/__checks__/edit-export.check.ts'], 'r2'],
  ['backend', 'npx', ['tsx', 'src/queues/__checks__/take-assembly.check.ts'], 'r2'],
];

const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice('--only='.length) : '';
if (only && only !== 'db' && only !== 'r2') {
  console.error(`--only takes db or r2, not "${only}"`);
  process.exit(1);
}
const withR2 = only === 'r2' || process.argv.includes('--r2');
const withServices = withR2 || only === 'db' || process.argv.includes('--services');
const ok0 = (r) => r.status === 0;

// Every check file on disk must be listed above: the folders are read directly, so a new check is
// enforced from the moment it is written, not only once git knows the file.
const SKIP_DIRS = new Set(['node_modules', '.git', '.claude', '.next', 'dist', 'build', 'out', 'coverage', '.results', 'test-results', '.turbo', '.venv', 'venv', '__pycache__']);
function checkFiles(dir, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) checkFiles(path.join(dir, entry.name), found); continue; }
    if (path.basename(dir) === '__checks__' && /\.check\.[cm]?[jt]s$/.test(entry.name)) found.push(path.relative(root, path.join(dir, entry.name)));
  }
  return found;
}
const onDisk = checkFiles(root).sort();
const listed = new Set(CHECKS.map(([dir, , args]) => path.join(dir, args[args.length - 1])));
const missing = onDisk.filter((f) => !listed.has(f));
const gone = [...listed].filter((f) => !onDisk.includes(f));
if (gone.length) {
  console.error(`Listed in scripts/run-checks.mjs but not on disk, remove them:\n  ${gone.join('\n  ')}`);
  process.exit(1);
}
if (missing.length) {
  console.error(`Not in scripts/run-checks.mjs, add them:\n  ${missing.join('\n  ')}`);
  process.exit(1);
}

let failed = 0;
let skipped = 0;
for (const [dir, cmd, args, needs] of CHECKS) {
  const name = path.join(dir, args[args.length - 1]);
  if (only && needs !== only) { skipped++; continue; }
  if (needs === 'db' && !withServices) { skipped++; console.log(`skip  ${name} (needs Mongo + Redis: --services)`); continue; }
  if (needs === 'r2' && !withR2) { skipped++; console.log(`skip  ${name} (needs Mongo, Redis and R2 keys: --r2)`); continue; }
  const started = Date.now();
  const r = spawnSync(cmd, args, { cwd: path.join(root, dir), encoding: 'utf8', env: process.env });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  const lines = out.split('\n').reverse();
  const summary = lines.find((l) => /\d+ passed|ALL PASS/i.test(l)) ?? (ok0(r) ? '' : lines[0] ?? '');
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}  ${summary.trim()}  (${((Date.now() - started) / 1000).toFixed(1)}s)`);
  if (!ok) console.log(out.split('\n').slice(-25).map((l) => `      ${l}`).join('\n'));
}
console.log(`\n${CHECKS.length - failed - skipped} passed, ${failed} failed, ${skipped} skipped`);
process.exit(failed ? 1 : 0);
