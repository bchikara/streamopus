import fs from 'fs';
import path from 'path';
import { type IProject, type IRecording } from '../models/Project';
import { Track } from '../models/Track';
import { Transcript } from '../models/Transcript';
import { logger } from '../utils/logger';
import { deleteVersions } from './editVersions';
import { purgeRecordingData } from './recordingPurge';

/**
 * Deletes one recording the caller owns with everything it owns: its queued jobs stopped, waveforms dropped,
 * its edits, versions, exports and transcript, its stored files (recordingPurge.ts), and its place in the show.
 * The Library's delete (DELETE /api/recordings/:id) and the editor's "Remove from show" (mediaBinController)
 * both end here. The caller has checked `project` is the caller's and holds `recording`.
 */
export async function removeRecording(recording: IRecording, project: IProject): Promise<{ files: number; failed: number }> {
  const id = String(recording._id);
  const { QueueManagementService } = await import('./queueManagementService');
  await QueueManagementService.cancelExtractionJobs(id);
  await QueueManagementService.cancelTranscriptionJobs(id);
  await QueueManagementService.cancelTranslationJobs(id);
  await QueueManagementService.cancelWaveformJobs(id);

  const { WaveformCache } = await import('./waveformCache');
  for (const track of recording.tracks) if (track.id) await WaveformCache.invalidate(track.id);
  for (const track of await Track.find({ recordingId: id }).select('_id').lean<Array<{ _id: unknown }>>()) await WaveformCache.invalidate(String(track._id));

  // Edits and exports are removed by purgeRecordingData below, which deletes their stored files and covers first.
  // Deleting the Export rows here (as before) left every export file of the take in storage: the purge found no rows.
  await deleteVersions({ recordingId: id });
  if (recording.transcriptId) {
    await Transcript.findByIdAndDelete(recording.transcriptId).catch((e: Error) => logger.warn('Failed to delete transcript', { error: e.message }));
  }

  // Tracks, clips, uploads and their stored files go with the recording.
  const purged = await purgeRecordingData(recording);
  for (const track of recording.tracks) {
    if (!track.url) continue;
    try {
      const filePath = path.join(process.cwd(), track.url);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch (e) {
      logger.warn(`Failed to delete file ${track.url}`, { error: (e as Error).message });
    }
  }

  project.recordings = project.recordings.filter((recId) => String(recId) !== id);
  await project.save();
  await recording.deleteOne();
  await QueueManagementService.broadcastQueuePositions();
  return purged;
}
