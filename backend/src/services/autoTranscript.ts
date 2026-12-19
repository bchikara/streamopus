import { env } from '../config/env';
import { Project, Recording } from '../models/Project';
import { Track } from '../models/Track';
import { Transcript } from '../models/Transcript';
import { logger } from '../utils/logger';
import { startTranscription } from './transcriptStart';
import { autoAiAllowed, autoResultsOn } from './tools/autoResults';

/**
 * The transcript of an added file starts by itself once the file is editable
 * and its sound is ready (the extracted MP3 of a video, or the audio file).
 * Called when either of those finishes (media/prepare.ts, the audio
 * extraction job); the first call that finds everything ready claims it.
 * When the plan or its AI minutes refuse it, the Library says why and keeps
 * the button. Never throws.
 */

const OFF = 'Automatic transcripts are off in Settings > AI services.';
const READ_ONLY = 'Automatic transcripts are paused until you choose a plan.';
const NO_SOUND = 'This file has no sound, so there is nothing to transcribe.';

async function settle(recordingId: string, transcript: 'skipped' | 'refused' | 'failed', note?: string): Promise<void> {
  await Recording.updateOne({ _id: recordingId }, { $set: { 'prep.transcript': transcript, ...(note ? { 'prep.transcriptNote': note } : {}) } });
}

export async function maybeAutoTranscribe(recordingId: string): Promise<void> {
  try {
    const recording = await Recording.findById(recordingId);
    if (!recording?.prep?.editable || recording.prep.transcript !== 'waiting') return;
    const tracks = await Track.find({ recordingId }).select('type status hasAudio').lean<Array<{ type: string; status: string; hasAudio?: boolean }>>();
    // The sound is still being taken out of the video: its end calls again.
    if (tracks.some((t) => t.status === 'processing')) return;
    const sound = tracks.some((t) => t.status === 'ready' && (t.type === 'audio' || t.hasAudio !== false));
    if (!env.UPLOAD_AUTO_TRANSCRIBE) { await settle(recordingId, 'skipped'); return; }
    if (!sound) { await settle(recordingId, 'skipped', NO_SOUND); return; }
    if (await Transcript.exists({ recordingId })) { await settle(recordingId, 'skipped'); return; }

    const project = await Project.findById(recording.projectId).select('userId').lean<{ userId: unknown }>();
    if (!project) { await settle(recordingId, 'failed', 'The show this file is in is gone.'); return; }
    // Settings > AI services "Automatic transcript and clips" (services/tools/autoResults.ts).
    if (!(await autoResultsOn(String(project.userId)))) { await settle(recordingId, 'skipped', OFF); return; }
    // After the trial: no AI work until the payer chooses a plan (the Transcript tab keeps its button, which says why).
    if (!(await autoAiAllowed(recordingId))) {
      await settle(recordingId, 'skipped', READ_ONLY);
      logger.info('Automatic transcript skipped: the payer is read-only', { recordingId });
      return;
    }
    const claimed = await Recording.updateOne({ _id: recordingId, 'prep.transcript': 'waiting' }, { $set: { 'prep.transcript': 'started' } });
    if (claimed.modifiedCount === 0) return;

    const started = await startTranscription(recording, String(project.userId));
    if (started.ok) { logger.info('Transcript started by itself', { recordingId }); return; }
    // Already running (someone pressed the button first) is not a failure.
    if (started.status === 409) return;
    // Not set up on this server: nothing failed, the Transcript tab says so calmly.
    if (started.code === 'ai-unavailable') { await settle(recordingId, 'skipped', started.message); return; }
    await settle(recordingId, started.limit ? 'refused' : 'failed', started.message);
    logger.info('Automatic transcript not started', { recordingId, reason: started.message });
  } catch (error) {
    logger.warn('Automatic transcript failed to start', { recordingId, error: (error as Error).message });
    await settle(recordingId, 'failed', 'The transcript did not start. Start it from the Transcript tab.').catch(() => undefined);
  }
}
