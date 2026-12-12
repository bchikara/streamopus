import type { Job } from 'bull';
import type { FootageKind } from '../../models/FootageJob';
import { startAttempt } from '../jobAttempt';
import { isFootageKind, makeStored, markTimedOut } from './store';

export interface FootageJobData { trackId: string; kind: FootageKind }

/**
 * One run of a footage job (queues/footageQueue.ts), stopped for real at the job's timeout (services/jobAttempt.ts):
 * the work's ffmpeg and upload see the attempt's signal (store.ts makeStored) and are killed, and a run that timed
 * out on its last attempt marks the row failed. `make` is injectable for queues/__checks__/footage-timeout-db.check.ts.
 */
export async function runFootageJob(job: Pick<Job<FootageJobData>, 'id' | 'attemptsMade' | 'opts' | 'data'>, make: typeof makeStored = makeStored): Promise<boolean> {
  const { trackId, kind } = job.data;
  if (!isFootageKind(kind)) return false;
  const attempt = startAttempt(job);
  try {
    return await attempt.run(() => make(trackId, kind));
  } catch (error) {
    if (!attempt.current() && attempt.final) await markTimedOut(trackId, kind);
    throw error;
  }
}
