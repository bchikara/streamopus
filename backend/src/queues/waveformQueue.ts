import Queue from 'bull';
import path from 'path';
import { Recording } from '../models/Project';
import { WaveformService } from '../services/waveformService';
import { getIO } from '../services/socketService';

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

  try {
    // Emit initial progress
    io.emit('waveform-progress', {
      recordingId,
      trackId,
      progress: 0,
      status: 'Starting waveform generation...',
    });

    // Generate waveform data
    const waveformData = await WaveformService.generateWaveform(audioFilePath);

    console.log(`✅ Waveform generated for recording ${recordingId}:`, waveformData.length, 'points');

    // Emit progress
    io.emit('waveform-progress', {
      recordingId,
      trackId,
      progress: 90,
      status: 'Saving waveform data...',
    });

    // Update the recording in database
    const recording = await Recording.findById(recordingId);
    if (recording) {
      const track = recording.tracks.find((t: any) => t.id === trackId);
      if (track) {
        track.waveformData = waveformData;
        await recording.save();

        console.log(`✅ Waveform data saved to track ${trackId}`);

        // Send WebSocket event to notify client
        io.emit('waveform-complete', {
          recordingId,
          trackId,
          waveformData,
        });

        console.log(`📡 Waveform complete event sent for recording ${recordingId}`);
      } else {
        throw new Error(`Track ${trackId} not found in recording ${recordingId}`);
      }
    } else {
      throw new Error(`Recording ${recordingId} not found`);
    }

    return { success: true, waveformDataLength: waveformData.length };
  } catch (error: any) {
    console.error(`❌ Waveform generation failed for recording ${recordingId}:`, error);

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
