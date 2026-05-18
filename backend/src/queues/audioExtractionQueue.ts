import Queue from 'bull';
import path from 'path';

import { AudioExtractionService } from '../services/audioExtractionService';
import { WaveformService } from '../services/waveformService';
import { R2FileManager } from '../services/r2Service';
import { Recording } from '../models/Project';
import { Track } from '../models/Track';
import { getIO } from '../services/socketService';
import { logger } from '../utils/logger';
import type { AudioExtractionJob } from '../types/jobs';

export type { AudioExtractionJob } from '../types/jobs';

const REDIS_HOST = process.env.REDIS_HOST || 'localhost';
const REDIS_PORT = parseInt(process.env.REDIS_PORT || '6379');

export const audioExtractionQueue = new Queue<AudioExtractionJob>('audio-extraction', {
  redis: { host: REDIS_HOST, port: REDIS_PORT },
});

function emitToUser(io: ReturnType<typeof getIO>, userId: string | undefined, event: string, data: unknown): void {
  if (userId) {
    io.to(`user:${userId}`).emit(event, data);
  } else {
    io.emit(event, data);
  }
}

audioExtractionQueue.process(async (job) => {
  const { recordingId, videoFilePath, recordingName, trackId, userId } = job.data;

  logger.info('Audio extraction started', { jobId: job.id, recordingId, trackId });

  const io = getIO();
  let localVideoPath: string | null = null;
  let localAudioPath: string | null = null;
  const isR2Key = videoFilePath.startsWith('uploads/');

  try {
    emitToUser(io, userId, 'audio-extraction-progress', { recordingId, trackId, progress: 0, status: 'Starting audio extraction' });

    if (isR2Key) {
      emitToUser(io, userId, 'audio-extraction-progress', { recordingId, trackId, progress: 5, status: 'Downloading video from storage' });
      localVideoPath = await R2FileManager.downloadFromR2(videoFilePath);
    } else {
      localVideoPath = videoFilePath;
    }

    localAudioPath = await AudioExtractionService.extractAudioFromVideo(
      localVideoPath,
      recordingName,
      (progress) => {
        const scaled = 15 + Math.round(progress * 0.55);
        emitToUser(io, userId, 'audio-extraction-progress', { recordingId, trackId, progress: scaled, status: `Extracting audio: ${progress}%` });
      }
    );

    const audioDuration = await AudioExtractionService.getAudioDuration(localAudioPath);
    const audioFileName = path.basename(localAudioPath);

    let audioR2Key: string;
    let audioUrl: string;

    if (isR2Key) {
      emitToUser(io, userId, 'audio-extraction-progress', { recordingId, trackId, progress: 75, status: 'Uploading audio to storage' });
      const uploadResult = await R2FileManager.uploadToR2(localAudioPath, 'audio');
      audioR2Key = uploadResult.key;
      audioUrl = uploadResult.url;
    } else {
      audioR2Key = path.relative(process.cwd(), localAudioPath);
      audioUrl = audioR2Key;
    }

    let waveformData: number[] | undefined;
    try {
      emitToUser(io, userId, 'audio-extraction-progress', { recordingId, trackId, progress: 85, status: 'Generating waveform' });
      waveformData = await WaveformService.generateWaveform(localAudioPath);
    } catch (err) {
      logger.warn('Waveform generation failed — continuing without waveform', { recordingId, error: (err as Error).message });
    }

    const track = await Track.findById(trackId);
    if (!track) {
      logger.warn('Track not found after audio extraction', { trackId });
      return { success: false };
    }

    track.s3Key = audioR2Key;
    track.url = audioUrl;
    track.duration = audioDuration;
    track.sourceName = audioFileName;
    track.status = 'ready';
    track.waveformData = waveformData;
    await track.save();

    const videoTrack = await Track.findOne({ recordingId, type: 'video' });
    if (videoTrack && videoTrack.duration === 0) {
      videoTrack.duration = audioDuration;
      await videoTrack.save();
    }

    const recording = await Recording.findById(recordingId);
    if (recording) {
      recording.duration = audioDuration;
      await recording.save();
    }

    emitToUser(io, userId, 'audio-extraction-complete', {
      recordingId,
      trackId: String(track._id),
      track: {
        id: String(track._id),
        name: audioFileName,
        type: 'audio',
        url: audioR2Key,
        duration: audioDuration,
        status: 'ready',
        waveformData,
      },
    });

    logger.info('Audio extraction complete', { jobId: job.id, recordingId, trackId });
    return { success: true, audioFilePath: audioR2Key };
  } catch (error) {
    logger.error('Audio extraction failed', { jobId: job.id, recordingId, trackId, error: (error as Error).message });

    const track = await Track.findById(trackId);
    if (track) {
      track.status = 'error';
      await track.save();
      emitToUser(io, userId, 'audio-extraction-error', { recordingId, trackId: String(track._id), error: (error as Error).message });
    }

    throw error;
  } finally {
    if (isR2Key) {
      if (localVideoPath) await R2FileManager.deleteTempFile(localVideoPath);
      if (localAudioPath) await R2FileManager.deleteTempFile(localAudioPath);
    }
  }
});

audioExtractionQueue.on('completed', (job) => {
  logger.debug('Audio extraction job completed', { jobId: job.id });
});

audioExtractionQueue.on('failed', (job, err) => {
  logger.error('Audio extraction job failed', { jobId: job?.id, recordingId: job?.data?.recordingId, error: err.message });
});

audioExtractionQueue.on('error', (error) => {
  logger.error('Audio extraction queue error', error);
});
