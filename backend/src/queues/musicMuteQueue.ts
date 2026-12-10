import Queue from 'bull';
import { muteComputerSound } from '../services/musicFilter';
import { logger } from '../utils/logger';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';
import type { SoundMute } from '../utils/musicFilter';

/**
 * "Mute computer sound here" (rec-music-filter): silences stretches of a take's computer-sound
 * tracks in their files (services/musicFilter.ts muteComputerSound). Two tries.
 */

export interface MusicMuteJob { recordingId: string; mutes: SoundMute[] }

export const musicMuteQueue = new Queue<MusicMuteJob>('music-mute', { redis: redisOptions() });
const watch = monitorQueue(musicMuteQueue);

workOn(musicMuteQueue).process(watch(async (job) => {
  await muteComputerSound(job.data.recordingId, job.data.mutes);
}));

musicMuteQueue.on('failed', (job, err) => logger.error('Muting computer sound failed', { recordingId: job.data.recordingId, error: err.message }));
musicMuteQueue.on('error', (error) => logger.error('Music mute queue error', error));

export async function enqueueMusicMute(data: MusicMuteJob): Promise<void> {
  await musicMuteQueue.add(data, { attempts: 2, backoff: { type: 'fixed', delay: 30_000 }, removeOnComplete: 50, removeOnFail: 100 });
}
