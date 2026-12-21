import { startInviteReminders } from '../services/inviteReminders';
import { startUploadWatch } from '../services/uploadNotice';
import { startAutoDeclareWatch } from '../services/autoDeclare';
import { startRetentionSweeps } from '../services/retention';
import { startEngager } from '../services/engage/engine';
import { startExpiryWatch } from '../services/social/expiryWatch';
import { startCollabTick } from '../services/collabTick';
import { startAnalyticsLoop } from '../services/social/analyticsLoop';
import { startStreamUsage } from '../services/usage';
import { pushLiveState } from '../services/liveStreams';
import { broadcastStage } from '../services/stageState';
import { getIOSafe } from '../services/socketService';
import { recoverTranscripts } from '../services/transcriptRecovery';
import { startDailyBackup } from '../queues/backupQueue';
import { recoverSocialPosts } from '../queues/socialPublishQueue';
import { recoverWebhookDeliveries } from '../queues/webhookQueue';
import { recoverMeetingReminders } from '../queues/meetingReminderQueue';
import { recoverPublisher } from '../queues/publisherQueue';
import { recoverCrmSyncs } from '../queues/crmSyncQueue';
import { startPackSweep } from '../queues/packSweepQueue';
import { startTrashSweep } from '../queues/trashQueue';
import { startDomainRecheck } from '../queues/domainRecheckQueue';
import { startContentExportExpiry } from '../queues/contentExportQueue';
import { startLmsPackageExpiry } from '../queues/lmsPackageQueue';
import { startMetricsSweep } from '../queues/socialMetricsQueue';
import { startSeriesFill } from '../queues/seriesQueue';
import { startLifecycleEmail } from '../queues/lifecycleQueue';
import { startExportRecovery } from '../queues/editExportQueue';
import { logger } from '../utils/logger';

/**
 * Recoveries and timed loops that belong with the queue workers: they run on
 * a process that runs jobs (PROCESS_ROLE all or worker) with TIMED_LOOPS on,
 * never on an api-only one. Run them on ONE process (docs/DEPLOY.md "Scaling"):
 * reminders, the Engager and stream usage claim their rows, but the upload
 * notice and export recovery read then write, so two copies could double a
 * notice or a recovery. Job processing itself scales to any number of workers.
 */

const failed = (what: string) => (e: Error) => logger.error(`${what} failed`, { error: e.message });

async function recoverJobs(): Promise<void> {
  await recoverTranscripts().catch(failed('Transcript recovery'));
  await recoverSocialPosts().catch(failed('Social post recovery'));
  await recoverWebhookDeliveries().catch(failed('Webhook delivery recovery'));
  await recoverMeetingReminders().catch(failed('Meeting reminder recovery'));
  await recoverPublisher().catch(failed('Publisher recovery'));
  await recoverCrmSyncs().catch(failed('CRM sync recovery'));
}

function startLoops(): void {
  startInviteReminders();
  // A take upload that went quiet reaches the host's inbox (services/uploadNotice.ts).
  startUploadWatch();
  // A closed browser never leaves a take waiting: the server finishes the part with what arrived (services/autoDeclare.ts).
  startAutoDeclareWatch();
  // Deletes what the retention schedule promises (docs/legal/DATA_RETENTION.md): unused name-only guests.
  startRetentionSweeps();
  startEngager();
  // Publishing accounts whose sign-in ends soon get a warning; ended ones hold their posts (services/social/expiryWatch.ts).
  startExpiryWatch();
  // Approval due reminders and batched collaboration email (services/collabTick.ts).
  startCollabTick();
  // Audience details and followed channels, read once a day (services/social/analyticsLoop.ts).
  startAnalyticsLoop();
  // A stream that fails or drops between polls reaches every studio's live chip and Go live panel
  // (on a worker the emit goes through the Redis adapter to the API instances).
  // A stream that ended also stops "since we went live" timers (utils/showClock.ts) through the stage state.
  startStreamUsage((ids) => { const io = getIOSafe(); if (io) ids.forEach((id) => { void pushLiveState(io, id); void broadcastStage(io, id).catch(() => undefined); }); });
  startExportRecovery();
  void startDailyBackup().catch(failed('Backup schedule'));
  // Results of published posts, read on a schedule by their age (services/social/metrics).
  void startMetricsSweep().catch(failed('Post results schedule'));
  // Show pack imports scanned but never added: their rows and stored files (services/packs/sweep.ts).
  void startPackSweep().catch(failed('Pack import sweep schedule'));
  // Repeating bookings: the next dates made ahead as real sessions (services/series/occurrences.ts).
  void startSeriesFill().catch(failed('Series schedule'));
  // Takes, edits and podcast episodes in the Trash for 30 days are deleted forever (services/trash/purge.ts).
  void startTrashSweep().catch(failed('Trash purge schedule'));
  // Verified custom and SSO domains read again every 6 hours; 4 misses in a row unverify (services/domainRecheck.ts).
  void startDomainRecheck().catch(failed('Domain re-check schedule'));
  // Download all my content: stored parts removed 7 days after they were ready (services/contentExport/store.ts).
  void startContentExportExpiry().catch(failed('Content export expiry schedule'));
  // Export for LMS: package zips removed 7 days after they were ready (services/lms/store.ts).
  void startLmsPackageExpiry().catch(failed('LMS package expiry schedule'));
  // Renewal and trial reminders, welcome and activation, usage alerts, weekly digest, win-back (services/lifecycle/tick.ts).
  void startLifecycleEmail().catch(failed('Lifecycle email schedule'));
}

export async function startBackgroundWork(): Promise<void> {
  await recoverJobs();
  startLoops();
}
