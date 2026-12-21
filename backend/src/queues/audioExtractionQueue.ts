import Queue from 'bull';
import { POSTER_RESET } from '../services/posterUrl';
import path from 'path';

import { AudioExtractionService } from '../services/audioExtractionService';
import { WaveformService } from '../services/waveformService';
import { R2FileManager } from '../services/r2Service';
import { Recording } from '../models/Project';
import { Track } from '../models/Track';
import { getIO, getIOSafe } from '../services/socketService';
import { logger } from '../utils/logger';
import type { AudioExtractionJob } from '../types/jobs';
import { emitToRecordingOwner } from '../services/ownerEmit';
import { maybeAutoTranscribe } from '../services/autoTranscript';
import { monitorQueue } from '../services/monitoring/jobs';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

export type { AudioExtractionJob } from '../types/jobs';


export const audioExtractionQueue = new Queue<AudioExtractionJob>('audio-extraction', {
  redis: redisOptions(),
});
const watch = monitorQueue(audioExtractionQueue);

// Progress emits are best-effort UI updates — they must NEVER fail the job.
// getIO() throws "Socket.io not initialized" in some worker contexts, which was
// crashing extraction before it could set duration. Resolve io lazily + guard.
function safeIO(): ReturnType<typeof getIO> | null {
  return getIOSafe();
}

function emitToUser(io: ReturnType<typeof getIO> | null, userId: string | undefined, event: string, data: unknown): void {
  if (!io) return;
  try {
    if (userId) {
      io.to(`user:${userId}`).emit(event, data);
    } else {
      emitToRecordingOwner(event, data);
    }
  } catch {
    /* non-critical: never let a UI emit break extraction */
  }
}

// Best-effort poster-frame thumbnail: generate a JPG from the video, upload to
// R2, and store its key on the recording. NEVER throws — a snapshot failure must
// not affect audio extraction or duration (the card falls back to a cover).
async function generateAndStoreThumbnail(recordingId: string, localVideoPath: string): Promise<void> {
  try {
    const jpgPath = await AudioExtractionService.generatePosterFrame(localVideoPath);
    if (!jpgPath) return;
    const { key } = await R2FileManager.uploadToR2(jpgPath, 'image');
    // posterPick: picked from a frame that is not black already (thumbnails/posterFrame.ts), so no later check.
    await Recording.findByIdAndUpdate(recordingId, { $set: { thumbnail: key, posterPick: 1 }, $unset: POSTER_RESET });
    try { const fs = await import('fs'); fs.unlinkSync(jpgPath); } catch { /* temp cleanup */ }
    logger.info('Thumbnail generated', { recordingId, key });
  } catch (err) {
    logger.warn('Thumbnail generation skipped', { recordingId, error: (err as Error).message });
  }
}

workOn(audioExtractionQueue).process(watch(async (job) => {
  const { recordingId, videoFilePath, recordingName, trackId, userId } = job.data;

  logger.info('Audio extraction started [safeIO-build-v2]', { jobId: job.id, recordingId, trackId });

  const io = safeIO();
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

    // Poster-frame snapshot — works for both normal and muted videos (frames
    // exist regardless of audio). Best-effort; runs before the audio branch.
    await generateAndStoreThumbnail(recordingId, localVideoPath);

    // Muted/silent videos have no audio stream — extracting would make FFmpeg
    // error (this was leaving the audio track in "error" and duration at 0:00).
    // Detect it, set the real duration from the video, drop the placeholder
    // audio track, and finish cleanly.
    const hasAudio = await AudioExtractionService.hasAudioStream(localVideoPath);
    if (!hasAudio) {
      const clipDuration = await AudioExtractionService.getMediaDuration(localVideoPath);
      logger.info('No audio stream — skipping extraction', { recordingId, trackId, clipDuration });

      const videoTrack = await Track.findOne({ recordingId, type: 'video' });
      if (videoTrack && (!videoTrack.duration || videoTrack.duration === 0)) {
        videoTrack.duration = clipDuration;
        await videoTrack.save();
      }
      const recording = await Recording.findById(recordingId);
      if (recording) {
        if (!recording.duration || recording.duration === 0) recording.duration = clipDuration;
        recording.trackIds = (recording.trackIds || []).filter((id) => String(id) !== String(trackId));
        await recording.save();
      }
      await Track.findByIdAndDelete(trackId);

      emitToUser(io, userId, 'audio-extraction-complete', {
        recordingId, trackId: String(trackId), removed: true, reason: 'no-audio',
      });
      await maybeAutoTranscribe(recordingId);
      return { success: true, noAudio: true };
    }

    localAudioPath = await AudioExtractionService.extractAudioFromVideo(
      localVideoPath,
      recordingName,
      (progress) => {
        const scaled = 15 + Math.round(progress * 0.55);
        emitToUser(io, userId, 'audio-extraction-progress', { recordingId, trackId, progress: scaled, status: `Extracting audio: ${progress}%` });
      }
    );

    // Probe the SOURCE VIDEO for the authoritative duration — a silent video
    // yields a 0-length extracted audio, so audio duration alone would be 0:00.
    const videoDuration = await AudioExtractionService.getMediaDuration(localVideoPath);
    const audioDuration = await AudioExtractionService.getAudioDuration(localAudioPath);
    // The real clip length: prefer the video's, fall back to audio's.
    const clipDuration = videoDuration || audioDuration;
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
    // Audio track keeps its own length, but never 0 when we know the clip length.
    track.duration = audioDuration || clipDuration;
    track.sourceName = audioFileName;
    track.status = 'ready';
    track.waveformData = waveformData;
    await track.save();

    const videoTrack = await Track.findOne({ recordingId, type: 'video' });
    if (videoTrack && (!videoTrack.duration || videoTrack.duration === 0)) {
      videoTrack.duration = clipDuration;
      await videoTrack.save();
    }

    const recording = await Recording.findById(recordingId);
    if (recording && (!recording.duration || recording.duration === 0)) {
      recording.duration = clipDuration;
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
    // An added file's transcript waits for this sound (services/autoTranscript.ts).
    await maybeAutoTranscribe(recordingId);
    return { success: true, audioFilePath: audioR2Key };
  } catch (error) {
    logger.error('Audio extraction failed', { jobId: job.id, recordingId, trackId, error: (error as Error).message });

    const track = await Track.findById(trackId);
    if (track) {
      track.status = 'error';
      await track.save();
      emitToUser(io, userId, 'audio-extraction-error', { recordingId, trackId: String(track._id), error: (error as Error).message });
    }
    await maybeAutoTranscribe(recordingId);

    throw error;
  } finally {
    if (isR2Key) {
      if (localVideoPath) await R2FileManager.deleteTempFile(localVideoPath);
      if (localAudioPath) await R2FileManager.deleteTempFile(localAudioPath);
    }
  }
}));

audioExtractionQueue.on('completed', (job) => {
  logger.debug('Audio extraction job completed', { jobId: job.id });
});

audioExtractionQueue.on('failed', (job, err) => {
  logger.error('Audio extraction job failed', { jobId: job?.id, recordingId: job?.data?.recordingId, error: err.message });
});

audioExtractionQueue.on('error', (error) => {
  logger.error('Audio extraction queue error', error);
});
