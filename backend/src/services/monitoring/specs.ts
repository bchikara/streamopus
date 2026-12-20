/**
 * Every queue and timed worker the backend runs, with the alert thresholds
 * docs/OPS_MONITORING.md lists (starting assumptions, tune after a few weeks
 * of real traffic). A queue file that is not listed here fails the check
 * __checks__/health-aggregate.check.ts, so a new queue cannot ship unwatched.
 *
 * maxWaitMin: the oldest job ready to run has waited longer than this ->
 *   the queue is reported as `backlog` (and alerted on).
 * maxFailed15m: this many failed jobs in 15 minutes -> `failing`.
 */

export interface QueueSpec { feature: string; label: string; maxWaitMin: number; maxFailed15m: number }

export const QUEUE_SPECS: Record<string, QueueSpec> = {
  'take-assembly': { feature: 'take-assembly', label: 'Take assembly (studio recordings)', maxWaitMin: 10, maxFailed15m: 2 },
  'clip-render': { feature: 'clip-render', label: 'Clip render (clips and audiograms)', maxWaitMin: 15, maxFailed15m: 3 },
  'quote-video': { feature: 'quote-video', label: 'Quote card videos', maxWaitMin: 15, maxFailed15m: 3 },
  podcast: { feature: 'podcast-publish', label: 'Podcast episode publish', maxWaitMin: 15, maxFailed15m: 2 },
  // Scheduled posts wait on purpose; jobs are delayed until publishAt, so only ready ones count as waiting.
  'social-publish': { feature: 'social-publish', label: 'Publishing to YouTube, TikTok, Instagram, Facebook, LinkedIn and X', maxWaitMin: 15, maxFailed15m: 3 },
  publisher: { feature: 'publisher', label: 'Publisher worker (drafts posts from clips)', maxWaitMin: 30, maxFailed15m: 3 },
  // One repeatable pass every 15 min; a backlog means passes are piling up behind a slow platform.
  'social-metrics': { feature: 'social-analytics', label: 'Post results from connected platforms', maxWaitMin: 45, maxFailed15m: 2 },
  // One repeatable pass an hour: the next dates of every repeating booking (services/series/occurrences.ts).
  'session-series': { feature: 'recurring-sessions', label: 'Next dates of repeating bookings', maxWaitMin: 120, maxFailed15m: 2 },
  // One repeatable pass an hour: expired show pack imports (services/packs/sweep.ts).
  // One repeatable pass an hour: items in the Trash for 30 days are deleted forever (services/trash/purge.ts).
  // One build at a time (each copies every file of an account) plus an hourly expiry pass.
  'content-export': { feature: 'content-export', label: 'Download all my content (archives)', maxWaitMin: 120, maxFailed15m: 2 },
  // Export for LMS (services/lms/): a SCORM zip per package, two at a time, plus an hourly expiry pass.
  'lms-package': { feature: 'lms-export', label: 'Export for LMS (SCORM packages)', maxWaitMin: 60, maxFailed15m: 2 },
  // One job per "Mute computer sound here" (services/musicFilter.ts): a re-encode of a take's computer sound.
  'music-mute': { feature: 'rec-music-filter', label: 'Muting computer sound in a take', maxWaitMin: 15, maxFailed15m: 3 },
  'trash-purge': { feature: 'trash', label: 'Trash: delete forever after 30 days', maxWaitMin: 120, maxFailed15m: 2 },
  // One repeatable pass an hour: verified custom and SSO domains whose DNS was last read 6 hours ago (services/domainRecheck.ts).
  'domain-recheck': { feature: 'domains', label: 'Re-checking verified domains', maxWaitMin: 120, maxFailed15m: 2 },
  'lifecycle-email': { feature: 'lifecycle-email', label: 'Renewal reminders and lifecycle email', maxWaitMin: 120, maxFailed15m: 2 },
  'pack-sweep': { feature: 'show-pack-import', label: 'Expired show pack imports', maxWaitMin: 120, maxFailed15m: 2 },
  'backup-copy': { feature: 'backup-copy', label: 'Server backup copy of each person', maxWaitMin: 15, maxFailed15m: 2 },
  'media-prepare': { feature: 'media-prepare', label: 'Media prepare (added files)', maxWaitMin: 10, maxFailed15m: 3 },
  'clip-detection': { feature: 'clip-detection', label: 'Clip detection', maxWaitMin: 30, maxFailed15m: 3 },
  transcription: { feature: 'transcription', label: 'Transcription', maxWaitMin: 30, maxFailed15m: 3 },
  'audio-extraction': { feature: 'audio-extraction', label: 'Audio extraction', maxWaitMin: 10, maxFailed15m: 3 },
  'waveform-generation': { feature: 'waveform', label: 'Waveforms', maxWaitMin: 10, maxFailed15m: 5 },
  'audio-translation': { feature: 'audio-translation', label: 'Audio translation', maxWaitMin: 30, maxFailed15m: 3 },
  'edit-export': { feature: 'edit-export', label: 'Editor exports', maxWaitMin: 30, maxFailed15m: 3 },
  footage: { feature: 'footage', label: 'Footage (steady / keep in frame)', maxWaitMin: 30, maxFailed15m: 3 },
  'clean-sound': { feature: 'clean-sound', label: 'Clean sound', maxWaitMin: 20, maxFailed15m: 3 },
  'audio-enhance': { feature: 'audio-enhance', label: 'Audio enhance', maxWaitMin: 30, maxFailed15m: 3 },
  // Turns are delayed on purpose (15 s render polls, 60 s training polls); only ready ones count as waiting.
  'ai-avatar': { feature: 'ai-avatars', label: 'AI avatar videos', maxWaitMin: 15, maxFailed15m: 3 },
  'multitrack-sync': { feature: 'multitrack-sync', label: 'Multitrack sync', maxWaitMin: 20, maxFailed15m: 2 },
  'program-recording': { feature: 'program-recording', label: 'Program recording', maxWaitMin: 10, maxFailed15m: 2 },
  'recording-processing': { feature: 'recording-processing', label: 'Recording processing', maxWaitMin: 10, maxFailed15m: 3 },
  'url-import': { feature: 'url-import', label: 'Import from a link', maxWaitMin: 15, maxFailed15m: 5 },
  // Reminders wait until 9:00 on the due day on purpose; only ready ones count as waiting.
  'meeting-reminders': { feature: 'meeting-reminders', label: 'Meeting action item reminders', maxWaitMin: 15, maxFailed15m: 3 },
  // Retries wait on purpose (delayed jobs); a receiver that is down does not fail jobs, so failures here are Cue's own.
  'webhook-delivery': { feature: 'webhooks', label: 'Outgoing webhooks (public API)', maxWaitMin: 10, maxFailed15m: 3 },
  // Webinar registrants to HubSpot, Salesforce, Mailchimp; retries wait on purpose, a vendor that refuses does not fail jobs.
  'crm-sync': { feature: 'webinar-crm', label: 'Webinar CRM sync (HubSpot, Salesforce, Mailchimp)', maxWaitMin: 10, maxFailed15m: 3 },
  'db-backup':{ feature: 'db-backup', label: 'Database backup and restore drill', maxWaitMin: 60, maxFailed15m: 1 },
};

/** Timed loops that are not queues. everyMs 0 = on demand (meeting chunks arrive with requests). */
export const WORKER_SPECS: Record<string, { label: string; everyMs: number }> = {
  'invite-reminders': { label: 'Invite and webinar reminders tick (also certificates)', everyMs: 60_000 },
  'upload-watch': { label: 'Unfinished upload notice sweep', everyMs: 5 * 60_000 },
  'take-auto-declare': { label: 'Takes finished without a closed browser', everyMs: 60_000 },
  'stream-health': { label: 'Live stream health monitor', everyMs: 3000 },
  'stream-delay': { label: 'Stream delay relays (delayed destinations)', everyMs: 1000 },
  'stream-usage': { label: 'Stream usage meter', everyMs: 2 * 60_000 },
  'live-viewers': { label: 'Live viewer counter', everyMs: 30_000 },
  retention: { label: 'Retention sweeps', everyMs: 6 * 3_600_000 },
  'export-recovery': { label: 'Export recovery', everyMs: 30_000 },
  'meeting-transcription': { label: 'Meeting live transcription', everyMs: 0 },
  'engage-poll': { label: 'Engager: comment polling and autopilot', everyMs: 60_000 },
  'alert-sources': { label: 'Stream alert sources sweep (stops sources of ended streams)', everyMs: 60_000 },
  'collab-mail': { label: 'Approval due reminders and batched comment emails', everyMs: 60_000 },
  'social-expiry': { label: 'Publishing accounts: warn before a connection ends, mark the ended ones', everyMs: 3_600_000 },
  'social-analytics': { label: 'Audience details and followed channels, read once a day', everyMs: 3_600_000 },
};
