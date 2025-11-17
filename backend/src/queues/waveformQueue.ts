import Queue from 'bull';
import path from 'path';
import mongoose from 'mongoose';
import { Recording } from '../models/Project';
import { Track } from '../models/Track';
import { WaveformService } from '../services/waveformService';
import { WaveformCache } from '../services/waveformCache';
import { getIO } from '../services/socketService';
import { R2FileManager } from '../services/r2FileManager';

export interface WaveformJob {
  recordingId: string;
  trackId: string;
  audioFilePath: string;
}

// Create Bull queue for waveform generation
export const waveformQueue = new Queue<WaveformJob>('waveform-generation', {
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
  },
});

// Process waveform generation jobs
waveformQueue.process(async (job) => {
  const { recordingId, trackId, audioFilePath } = job.data;

  console.log(`🎵 Starting waveform generation job for recording ${recordingId}, track ${trackId}`);

  const io = getIO();
  let localAudioPath: string | null = null;
  let extractedAudioPath: string | null = null; // For video audio extraction cleanup
  let downloadedFromR2Path: string | null = null; // Track R2 downloaded file for cleanup

  try {
    // Emit initial progress
    io.emit('waveform-progress', {
      recordingId,
      trackId,
      progress: 0,
      status: 'Starting waveform generation...',
    });

    // Check if audioFilePath is an R2 key (starts with "uploads/" or "processed/")
    const isR2Key = audioFilePath.startsWith('uploads/') || audioFilePath.startsWith('processed/');

    if (isR2Key) {
      console.log(`📥 Downloading from R2: ${audioFilePath}`);
      io.emit('waveform-progress', {
        recordingId,
        trackId,
        progress: 10,
        status: 'Downloading from cloud storage...',
      });

      // Download from R2 to temp location
      downloadedFromR2Path = await R2FileManager.downloadFromR2(audioFilePath);
      localAudioPath = downloadedFromR2Path;
      console.log(`✅ Downloaded to: ${localAudioPath}`);

      io.emit('waveform-progress', {
        recordingId,
        trackId,
        progress: 30,
        status: 'Preparing file...',
      });
    } else {
      // Local file path (backward compatibility)
      localAudioPath = audioFilePath;
    }

    // ✅ CHECK IF FILE IS VIDEO - Extract audio if needed
    const isVideoFile = localAudioPath.match(/\.(webm|mp4|mkv|mov|avi)$/i);

    if (isVideoFile) {
      console.log(`🎬 Video file detected - extracting audio: ${localAudioPath}`);
      io.emit('waveform-progress', {
        recordingId,
        trackId,
        progress: 40,
        status: 'Extracting audio from video...',
      });

      try {
        const { spawn } = await import('child_process');
        const fs = await import('fs');
        const os = await import('os');
        const pathModule = await import('path');

        // Create temp file for extracted audio
        extractedAudioPath = pathModule.join(
          os.tmpdir(),
          `waveform-audio-${trackId}-${Date.now()}.wav`
        );

        console.log(`📂 Extracting audio to: ${extractedAudioPath}`);

        // Ensure localAudioPath is not null
        if (!localAudioPath) {
          throw new Error('Local audio path is null');
        }

        // Extract audio using FFmpeg
        await new Promise<void>((resolve, reject) => {
          const ffmpeg: any = spawn('ffmpeg', [
            '-i', localAudioPath!,
            '-vn', // No video
            '-acodec', 'pcm_s16le', // PCM 16-bit
            '-ar', '44100', // 44.1kHz sample rate
            '-ac', '2', // Stereo
            '-y', // Overwrite output file
            extractedAudioPath!
          ]);

          let stderr = '';

          ffmpeg.stderr.on('data', (data: Buffer) => {
            stderr += data.toString();
          });

          ffmpeg.on('close', (code: number) => {
            if (code === 0) {
              console.log(`✅ Audio extracted successfully`);
              resolve();
            } else {
              reject(new Error(`FFmpeg exited with code ${code}: ${stderr}`));
            }
          });

          ffmpeg.on('error', (err: Error) => {
            reject(new Error(`FFmpeg error: ${err.message}`));
          });
        });

        // Use extracted audio for waveform generation
        localAudioPath = extractedAudioPath;

        io.emit('waveform-progress', {
          recordingId,
          trackId,
          progress: 60,
          status: 'Generating waveform from audio...',
        });
      } catch (error: any) {
        console.error(`❌ Failed to extract audio from video:`, error);

        // Clean up extracted audio if it exists
        if (extractedAudioPath) {
          try {
            const fs = await import('fs');
            if (fs.existsSync(extractedAudioPath)) {
              fs.unlinkSync(extractedAudioPath);
            }
          } catch (cleanupError) {
            console.error('Failed to cleanup extracted audio:', cleanupError);
          }
        }

        throw new Error(`Audio extraction failed: ${error.message}`);
      }
    }

    // ✅ CHECK CACHE FIRST - 1000x faster on cache hit (< 1ms vs 10s)
    console.log(`🔍 Checking waveform cache for track ${trackId}...`);
    const cachedWaveform = await WaveformCache.get(trackId);

    let waveformData: number[];

    if (cachedWaveform) {
      console.log(`⚡ Cache HIT! Using cached waveform for track ${trackId}`);
      waveformData = cachedWaveform;

      // Skip to 90% progress since we're using cache
      io.emit('waveform-progress', {
        recordingId,
        trackId,
        progress: 90,
        status: 'Using cached waveform data...',
      });
    } else {
      console.log(`⚠️  Cache MISS - Generating fresh waveform for track ${trackId}`);

      // Generate waveform data
      waveformData = await WaveformService.generateWaveform(localAudioPath);

      console.log(`✅ Waveform generated for recording ${recordingId}:`, waveformData.length, 'points');

      // ✅ CACHE THE GENERATED WAVEFORM (24 hour TTL)
      await WaveformCache.set(trackId, waveformData);
    }

    // Emit progress
    io.emit('waveform-progress', {
      recordingId,
      trackId,
      progress: 90,
      status: 'Saving waveform data...',
    });

    // Update waveform data in database
    // ✅ Handle both cases:
    // 1. Embedded tracks (Recording.tracks) - for uploads
    // 2. Track collection - for studio recordings
    let waveformSaved = false;

    // Try finding track in Track collection first (studio recordings)
    if (mongoose.Types.ObjectId.isValid(trackId)) {
      const trackDoc = await Track.findById(trackId);
      if (trackDoc) {
        trackDoc.waveformData = waveformData;
        await trackDoc.save();

        console.log(`✅ Waveform data saved to Track collection (${trackId})`);
        waveformSaved = true;
      }
    }

    // If not found in Track collection, try Recording.tracks (uploads)
    if (!waveformSaved) {
      const recording = await Recording.findById(recordingId);
      if (recording) {
        const track = recording.tracks.find((t: any) => t.id === trackId);
        if (track) {
          track.waveformData = waveformData;
          await recording.save();

          console.log(`✅ Waveform data saved to Recording.tracks (${trackId})`);
          waveformSaved = true;
        }
      }
    }

    if (!waveformSaved) {
      throw new Error(`Track ${trackId} not found in either Track collection or Recording.tracks`);
    }

    // Send WebSocket event to notify client
    io.emit('waveform-complete', {
      recordingId,
      trackId,
      waveformData,
    });

    console.log(`📡 Waveform complete event sent for recording ${recordingId}`);

    // Clean up temp files
    // 1. Clean up extracted audio from video
    if (extractedAudioPath) {
      try {
        const fs = await import('fs');
        if (fs.existsSync(extractedAudioPath)) {
          fs.unlinkSync(extractedAudioPath);
          console.log(`🗑️  Cleaned up extracted audio: ${extractedAudioPath}`);
        }
      } catch (cleanupError) {
        console.error('Failed to cleanup extracted audio:', cleanupError);
      }
    }

    // 2. Clean up R2 downloaded file (original video or audio file)
    if (downloadedFromR2Path) {
      await R2FileManager.deleteTempFile(downloadedFromR2Path);
    }

    return { success: true, waveformDataLength: waveformData.length };
  } catch (error: any) {
    console.error(`❌ Waveform generation failed for recording ${recordingId}:`, error);

    // Clean up temp files even on error
    // 1. Clean up extracted audio from video
    if (extractedAudioPath) {
      try {
        const fs = await import('fs');
        if (fs.existsSync(extractedAudioPath)) {
          fs.unlinkSync(extractedAudioPath);
          console.log(`🗑️  Cleaned up extracted audio after error: ${extractedAudioPath}`);
        }
      } catch (cleanupError) {
        console.error('Failed to cleanup extracted audio:', cleanupError);
      }
    }

    // 2. Clean up R2 downloaded file (original video or audio file)
    if (downloadedFromR2Path) {
      try {
        await R2FileManager.deleteTempFile(downloadedFromR2Path);
      } catch (cleanupError) {
        console.error('Failed to cleanup R2 temp file:', cleanupError);
      }
    }

    // Send WebSocket event for error
    io.emit('waveform-error', {
      recordingId,
      trackId,
      error: error.message,
    });

    throw error;
  }
});

// Log queue events and broadcast position updates
waveformQueue.on('completed', async (job) => {
  console.log(`✅ Waveform job ${job.id} completed`);

  // Broadcast updated queue positions to all waiting jobs
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

waveformQueue.on('failed', async (job, err) => {
  console.error(`❌ Waveform job ${job?.id} failed:`, err.message);

  // Emit failure event to notify frontend
  const io = getIO();
  if (job?.data) {
    io.emit('waveform-error', {
      recordingId: job.data.recordingId,
      trackId: job.data.trackId,
      error: err.message,
    });
  }

  // Remove failed job from queue to prevent zombies
  try {
    await job.remove();
    console.log(`🗑️  Removed failed waveform job ${job.id} from queue`);
  } catch (removeError) {
    console.error(`⚠️  Failed to remove job ${job.id}:`, removeError);
  }

  // Broadcast updated queue positions
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

waveformQueue.on('stalled', async (job) => {
  console.warn(`⚠️  Waveform job ${job.id} stalled - attempting recovery`);

  // Stalled jobs will automatically retry, but emit warning to frontend
  const io = getIO();
  io.emit('waveform-progress', {
    recordingId: job.data.recordingId,
    trackId: job.data.trackId,
    progress: 0,
    status: 'Retrying waveform generation...',
  });
});

waveformQueue.on('active', async (job) => {
  console.log(`🔄 Waveform job ${job.id} started processing`);

  // Broadcast updated queue positions (this job is no longer in waiting)
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

waveformQueue.on('error', (error) => {
  console.error('❌ Waveform queue error:', error);
});

// Clean up completed/failed jobs older than 1 hour
waveformQueue.clean(60 * 60 * 1000, 'completed');
waveformQueue.clean(60 * 60 * 1000, 'failed');

// Clean up stalled/failed jobs on startup to prevent zombies
(async () => {
  try {
    // Get all jobs and filter by state
    const allJobs = await waveformQueue.getJobs(['waiting', 'active', 'delayed', 'completed', 'failed']);

    let cleanedCount = 0;

    for (const job of allJobs) {
      // Skip null jobs (already removed from Redis)
      if (!job) continue;

      const state = await job.getState();

      // Remove failed jobs
      if (state === 'failed') {
        await job.remove();
        console.log(`🧹 Cleaned up failed waveform job ${job.id}`);
        cleanedCount++;
      }

      // Check if job is stalled (active but hasn't updated in a while)
      if (state === 'active') {
        const timeSinceUpdate = Date.now() - job.processedOn!;
        const isStalled = timeSinceUpdate > 30000; // 30 seconds

        if (isStalled) {
          await job.moveToFailed({ message: 'Job stalled on server restart' }, true);
          await job.remove();
          console.log(`🧹 Cleaned up stalled waveform job ${job.id}`);
          cleanedCount++;
        }
      }
    }

    if (cleanedCount > 0) {
      console.log(`🧹 Cleaned up ${cleanedCount} stalled/failed waveform jobs`);
    }
  } catch (error) {
    console.error('⚠️  Error cleaning up waveform queue on startup:', error);
  }
})();

console.log('✅ Waveform generation queue initialized');
