import Queue from 'bull';
import mongoose from 'mongoose';
import { Recording } from '../models/Project';
import { Track } from '../models/Track';
import { WaveformService } from '../services/waveformService';
import { WaveformCache } from '../services/waveformCache';
import { getIO } from '../services/socketService';
import { R2FileManager } from '../services/r2Service';
import { logger } from '../utils/logger';
import type { WaveformJob } from '../types/jobs';
import { emitToRecordingOwner } from '../services/ownerEmit';
import { ffArgs } from '../utils/ffmpegInput';
import { monitorQueue } from '../services/monitoring/jobs';

export type { WaveformJob } from '../types/jobs';

const REDIS_HOST = process.env.REDIS_HOST || 'localhost';
const REDIS_PORT = parseInt(process.env.REDIS_PORT || '6379');
const STALL_THRESHOLD_MS = 30_000;
const CHUNK_TTL_MS = 60 * 60 * 1000;
const VIDEO_EXTENSIONS = /\.(webm|mp4|mkv|mov|avi)$/i;
const R2_KEY_PREFIXES = ['uploads/', 'processed/'];

export const waveformQueue = new Queue<WaveformJob>('waveform-generation', {
  redis: { host: REDIS_HOST, port: REDIS_PORT },
});
const watch = monitorQueue(waveformQueue);

waveformQueue.process(watch(async (job) => {
  const { recordingId, trackId, audioFilePath } = job.data;
  // Best-effort io — getIO() can throw "Socket.io not initialized"; a UI emit
  // must never fail waveform generation.
  let io: ReturnType<typeof getIO> | null = null;
  try { io = getIO(); } catch { io = null; }
  let localAudioPath: string | null = null;
  let extractedAudioPath: string | null = null;
  let downloadedFromR2Path: string | null = null;

  const emitProgress = (progress: number, status: string) => {
    try { io?.emit('waveform-progress', { recordingId, trackId, progress, status }); } catch { /* non-critical */ }
  };

  try {
    emitProgress(0, 'Starting waveform generation...');

    const isR2Key = R2_KEY_PREFIXES.some(prefix => audioFilePath.startsWith(prefix));

    if (isR2Key) {
      emitProgress(10, 'Downloading from cloud storage...');
      downloadedFromR2Path = await R2FileManager.downloadFromR2(audioFilePath);
      localAudioPath = downloadedFromR2Path;
      emitProgress(30, 'Preparing file...');
    } else {
      localAudioPath = audioFilePath;
    }

    if (VIDEO_EXTENSIONS.test(localAudioPath)) {
      emitProgress(40, 'Extracting audio from video...');

      const { spawn } = await import('child_process');
      const os = await import('os');
      const pathModule = await import('path');

      extractedAudioPath = pathModule.join(os.tmpdir(), `waveform-audio-${trackId}-${Date.now()}.wav`);

      await new Promise<void>((resolve, reject) => {
        const ffmpeg = spawn('ffmpeg', ffArgs('ffmpeg', [
          '-i', localAudioPath!,
          '-vn', '-acodec', 'pcm_s16le', '-ar', '44100', '-ac', '2', '-y',
          extractedAudioPath!,
        ]));

        let stderr = '';
        ffmpeg.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });
        ffmpeg.on('close', (code: number) => {
          if (code === 0) resolve();
          else reject(new Error(`FFmpeg exited with code ${code}: ${stderr}`));
        });
        ffmpeg.on('error', (err: Error) => reject(new Error(`FFmpeg error: ${err.message}`)));
      });

      localAudioPath = extractedAudioPath;
      emitProgress(60, 'Generating waveform from audio...');
    }

    const cachedWaveform = await WaveformCache.get(trackId);
    let waveformData: number[];

    if (cachedWaveform) {
      waveformData = cachedWaveform;
      emitProgress(90, 'Using cached waveform data...');
    } else {
      waveformData = await WaveformService.generateWaveform(localAudioPath!);
      await WaveformCache.set(trackId, waveformData);
    }

    emitProgress(90, 'Saving waveform data...');

    let waveformSaved = false;

    if (mongoose.Types.ObjectId.isValid(trackId)) {
      const trackDoc = await Track.findById(trackId);
      if (trackDoc) {
        trackDoc.waveformData = waveformData;
        await trackDoc.save();
        waveformSaved = true;
      }
    }

    if (!waveformSaved) {
      const recording = await Recording.findById(recordingId);
      if (recording) {
        const track = recording.tracks.find((t) => t.id === trackId);
        if (track) {
          track.waveformData = waveformData;
          await recording.save();
          waveformSaved = true;
        }
      }
    }

    if (!waveformSaved) {
      throw new Error(`Track ${trackId} not found in Track collection or Recording.tracks`);
    }

    try { io?.emit('waveform-complete', { recordingId, trackId, waveformData }); } catch { /* non-critical */ }

    return { success: true, waveformDataLength: waveformData.length };
  } catch (error) {
    logger.error('Waveform generation failed', { recordingId, trackId, error: (error as Error).message });
    try { io?.emit('waveform-error', { recordingId, trackId, error: (error as Error).message }); } catch { /* non-critical */ }
    throw error;
  } finally {
    const fs = await import('fs');
    if (extractedAudioPath && fs.existsSync(extractedAudioPath)) {
      try { fs.unlinkSync(extractedAudioPath); } catch { /* best-effort cleanup */ }
    }
    if (downloadedFromR2Path) {
      try { await R2FileManager.deleteTempFile(downloadedFromR2Path); } catch { /* best-effort cleanup */ }
    }
  }
}));

waveformQueue.on('completed', async (job) => {
  logger.debug('Waveform job completed', { jobId: job.id });
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

waveformQueue.on('failed', async (job, err) => {
  logger.error('Waveform job failed', { jobId: job?.id, error: err.message });
  if (job?.data) {
    try { emitToRecordingOwner('waveform-error', { recordingId: job.data.recordingId, trackId: job.data.trackId, error: err.message }); } catch { /* non-critical */ }
  }
  try { await job.remove(); } catch { /* best-effort */ }
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

waveformQueue.on('stalled', async (job) => {
  logger.warn('Waveform job stalled', { jobId: job.id });
  try {
    emitToRecordingOwner('waveform-progress', {
      recordingId: job.data.recordingId, trackId: job.data.trackId,
      progress: 0, status: 'Retrying waveform generation...',
    });
  } catch { /* non-critical */ }
});

waveformQueue.on('active', async (job) => {
  logger.debug('Waveform job started', { jobId: job.id });
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

waveformQueue.on('error', (error) => {
  logger.error('Waveform queue error', error as Error);
});

waveformQueue.clean(CHUNK_TTL_MS, 'completed');
waveformQueue.clean(CHUNK_TTL_MS, 'failed');

(async () => {
  try {
    const allJobs = await waveformQueue.getJobs(['waiting', 'active', 'delayed', 'completed', 'failed']);
    let cleanedCount = 0;

    for (const job of allJobs) {
      if (!job) continue;
      const state = await job.getState();

      if (state === 'failed') {
        await job.remove();
        cleanedCount++;
        continue;
      }

      if (state === 'active' && job.processedOn && Date.now() - job.processedOn > STALL_THRESHOLD_MS) {
        await job.moveToFailed({ message: 'Job stalled on server restart' }, true);
        await job.remove();
        cleanedCount++;
      }
    }

    if (cleanedCount > 0) {
      logger.info('Waveform queue cleanup on startup', { cleanedCount });
    }
  } catch (error) {
    logger.error('Waveform queue startup cleanup failed', error as Error);
  }
})();

logger.info('Waveform generation queue initialized');
