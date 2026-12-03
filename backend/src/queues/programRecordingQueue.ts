import Queue from 'bull';

import { Recording } from '../models/Project';
import { Track } from '../models/Track';
import { setTakePart, PROGRAM_PART } from '../services/takeParts';
import { createVideoTracks } from '../services/uploadRecordingService';
import { egressClient } from '../services/livekitServer';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Attaches the finished-show file (services/programRecording.ts) to its take's
 * Recording once LiveKit has finished writing it to storage. Egress takes a few
 * seconds to finalise after stop, longer for long takes, so the job checks and
 * retries until the egress is complete, then saves one video track.
 *
 * Only a video track is created: its soundtrack is the mix of everyone's mics,
 * which are already transcribed one by one, so extracting it would transcribe
 * the show twice. The MP4 itself keeps the program sound.
 */

export interface ProgramRecordingJob {
  egressId: string;
  /** The take's Recording (Mongo id). */
  recordingId: string;
  hostUserId: string;
  key: string;
  name: string;
}

const ATTEMPTS = 120;
const RETRY_MS = 10_000;
const PROGRAM_SOURCE = 'program';

export const programRecordingQueue = new Queue<ProgramRecordingJob>('program-recording', {
  redis: redisOptions(),
});
const watch = monitorQueue(programRecordingQueue);

export async function addProgramRecordingJob(data: ProgramRecordingJob) {
  return programRecordingQueue.add(data, {
    jobId: `program-${data.egressId}`,
    attempts: ATTEMPTS,
    backoff: { type: 'fixed', delay: RETRY_MS },
    removeOnComplete: 100,
    removeOnFail: 200,
  });
}

class StillFinishing extends Error {}

async function attachTrack(data: ProgramRecordingJob, durationSec: number, size: number): Promise<void> {
  const recording = await Recording.findById(data.recordingId);
  if (!recording) throw new Error(`Recording ${data.recordingId} no longer exists`);
  const existing = await Track.findOne({ recordingId: recording._id, sourceId: PROGRAM_SOURCE }).select('_id');
  if (!existing) {
    const ids = await createVideoTracks({
      participantId: data.hostUserId,
      name: `${data.name} (finished show)`,
      size,
      mimeType: 'video/mp4',
      sourceId: PROGRAM_SOURCE,
      sourceType: 'program',
      durationSec,
      hasAudio: false,
    }, recording, data.key);
    await Recording.updateOne({ _id: recording._id }, { $addToSet: { trackIds: { $each: ids } }, $max: { duration: durationSec } });
  }
  await setTakePart(data.recordingId, PROGRAM_PART, 'ready');
}

workOn(programRecordingQueue).process(watch(async (job) => {
  const data = job.data;
  const { EgressStatus } = await import('livekit-server-sdk');
  const [info] = await (await egressClient()).listEgress({ egressId: data.egressId });
  if (!info) throw new Error(`Egress ${data.egressId} not found`);

  if (info.status === EgressStatus.EGRESS_STARTING || info.status === EgressStatus.EGRESS_ACTIVE || info.status === EgressStatus.EGRESS_ENDING) {
    throw new StillFinishing('The show file is still being written');
  }
  const file = info.fileResults[0];
  const usable = (info.status === EgressStatus.EGRESS_COMPLETE || info.status === EgressStatus.EGRESS_LIMIT_REACHED) && file && file.size > BigInt(0);
  if (!usable) {
    await setTakePart(data.recordingId, PROGRAM_PART, 'error', info.error || 'The show could not be recorded');
    logger.error('Program recording failed', { egressId: data.egressId, status: info.status, error: info.error });
    return;
  }
  const durationSec = Number(file.duration) / 1e9;
  await attachTrack(data, durationSec, Number(file.size));
  logger.info('Program recording saved', { egressId: data.egressId, recordingId: data.recordingId, durationSec });
}));

programRecordingQueue.on('failed', (job, error) => {
  if (job.attemptsMade < (job.opts.attempts ?? 1)) return;
  logger.error('Program recording gave up', { egressId: job.data.egressId, error: error.message });
  void setTakePart(job.data.recordingId, PROGRAM_PART, 'error', 'The show file never finished saving').catch(() => undefined);
});
