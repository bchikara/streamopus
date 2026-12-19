/**
 * Loads every queue, so each one is registered for /health/ready and, on a
 * process that runs jobs (config/processRole.ts), has its processor running.
 * Imported by server.ts and worker.ts. A new queue file must be listed here;
 * services/health/__checks__/health-aggregate.check.ts fails otherwise.
 */
import './aiAvatarQueue';
import './audioEnhanceQueue';
import './audioExtractionQueue';
import './audioTranslationQueue';
import './backupCopyQueue';
import './backupQueue';
import './crmSyncQueue';
import './cleanSoundQueue';
import './contentExportQueue';
import './clipDetectionQueue';
import './clipRenderQueue';
import './editExportQueue';
import './footageQueue';
import './lifecycleQueue';
import './lmsPackageQueue';
import './mediaPrepareQueue';
import './meetingReminderQueue';
import './multitrackSyncQueue';
import './packSweepQueue';
import './podcastQueue';
import './musicMuteQueue';
import './programRecordingQueue';
import './publisherQueue';
import './quoteVideoQueue';
import './recordingProcessingQueue';
import './seriesQueue';
import './socialMetricsQueue';
import './socialPublishQueue';
import './takeAssemblyQueue';
import './trashQueue';
import './domainRecheckQueue';
import './transcriptionQueue';
import './urlImportQueue';
import './waveformQueue';
import './webhookQueue';
