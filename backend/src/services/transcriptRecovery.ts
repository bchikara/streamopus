import { Project, Recording, type IRecording } from '../models/Project';
import { transcriptionQueue } from '../queues/transcriptionQueue';
import { startTranscription } from './transcriptStart';
import { logger } from '../utils/logger';

/**
 * At start-up: a take whose transcript reads "queued" or "processing" with no
 * job behind it (the server stopped between claiming it and queueing the job,
 * or the queue lost the job) would wait for ever. Each one is started again,
 * once, by the same rule as the Library's button. A job the previous process
 * was running is still in the queue as active; the queue runs it again by
 * itself, so it is left alone. Its release step runs before the server takes
 * requests, so no start of this process can be mistaken for a lost one.
 */
export async function recoverTranscripts(): Promise<void> {
  const live = await transcriptionQueue.getJobs(['waiting', 'active', 'delayed', 'paused']);
  const busy = new Set(live.map((j) => String((j?.data as { recordingId?: unknown } | undefined)?.recordingId ?? '')));
  const stuck = await Recording.find({ transcriptStatus: { $in: ['queued', 'processing'] } });
  const lost: IRecording[] = [];
  for (const recording of stuck) {
    if (busy.has(String(recording._id))) continue;
    // Released first (only if still stuck), so the normal start can claim it.
    const released = await Recording.updateOne({ _id: recording._id, transcriptStatus: { $in: ['queued', 'processing'] } }, { $set: { transcriptStatus: 'error' }, $unset: { transcriptProgress: 1 } });
    if (released.modifiedCount === 0) continue;
    recording.transcriptStatus = 'error';
    lost.push(recording);
  }
  // Starting again downloads the sound: in the background, so the server does not wait for it.
  for (const recording of lost) void restart(recording).catch((error: Error) => logger.warn('Transcript not restarted', { recordingId: String(recording._id), error: error.message }));
}

async function restart(recording: IRecording): Promise<void> {
  const owner = await Project.findById(recording.projectId).select('userId').lean<{ userId?: unknown }>();
  if (!owner?.userId) return;
  const started = await startTranscription(recording, String(owner.userId));
  logger.info('Transcript with no job behind it started again', { recordingId: String(recording._id), restarted: started.ok, ...(started.ok ? {} : { reason: started.message }) });
}
