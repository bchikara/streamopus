import Queue from 'bull';
import { RecordingProcessorService } from '../services/recordingProcessorService';
import { Recording } from '../models/Project';
import { Track } from '../models/Track';
import { getIO } from '../services/socketService';
// ✅ waveformQueue no longer needed - waveforms now generated in real-time!
import path from 'path';
import { v4 as uuidv4 } from 'uuid';

// ✅ PHASE 2: Simplified interface - queries Chunk collection instead of passing chunk data
export interface RecordingProcessingJob {
  recordingId: string;
  projectId: string;
}

// Create Bull queue for recording processing
export const recordingProcessingQueue = new Queue<RecordingProcessingJob>('recording-processing', {
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
  },
  defaultJobOptions: {
    attempts: 3, // Retry up to 3 times
    backoff: {
      type: 'exponential',
      delay: 60000, // Start with 1 minute delay
    },
    removeOnComplete: false, // Keep completed jobs for debugging
    removeOnFail: false, // Keep failed jobs for debugging
  },
});

// ✅ PHASE 2: Process recording processing jobs using new architecture
recordingProcessingQueue.process(async (job) => {
  const { recordingId, projectId } = job.data;

  console.log('\n╔═══════════════════════════════════════════════════════════╗');
  console.log('║   🎬 RECORDING PROCESSING JOB STARTED (PHASE 2/3)        ║');
  console.log('╚═══════════════════════════════════════════════════════════╝');
  console.log(`Job ID: ${job.id}`);
  console.log(`Recording ID: ${recordingId}`);
  console.log(`Project ID: ${projectId}`);
  console.log(`Attempt: ${job.attemptsMade + 1}/3`);

  // Get IO instance for progress updates
  const io = getIO();

  try {
    // Find recording
    const recording = await Recording.findById(recordingId);
    if (!recording) {
      throw new Error(`Recording not found: ${recordingId}`);
    }

    // Emit initial progress
    io.emit('recording-processing-progress', {
      recordingId,
      projectId,
      stage: 'starting',
      progress: 0,
      status: 'Starting recording processing...',
    });

    // ✅ PHASE 2: Process recording using new architecture
    // - Queries Chunk collection internally
    // - Creates Track documents
    // - Creates and updates ProcessingJob
    const result = await RecordingProcessorService.processRecording(
      recordingId,
      projectId,
      (stage, progress) => {
        // Emit progress updates via WebSocket
        const statusMessages: Record<string, string> = {
          downloading: `Downloading chunks: ${progress}%`,
          concatenating: `Combining chunks: ${progress}%`,
          'extracting-audio': `Extracting audio: ${progress}%`,
          'create_tracks': `Creating tracks: ${progress}%`,
          'update_recording': `Finalizing: ${progress}%`,
        };

        io.emit('recording-processing-progress', {
          recordingId,
          projectId,
          stage,
          progress,
          status: statusMessages[stage] || `Processing: ${progress}%`,
        });

        // Update job progress for Bull dashboard
        job.progress(progress);
      }
    );

    // ✅ Note: Recording is already updated by processRecording
    // - Track documents created in Track collection
    // - Recording.trackIds updated
    // - Recording.status set to 'ready'
    // - ProcessingJob created and completed

    console.log(`✅ Recording processed successfully`);
    console.log(`   Tracks created: ${result.trackIds.length}`);
    console.log(`   Duration: ${result.duration}s`);
    console.log(`   ProcessingJob: ${result.processingJobId}`);

    // Emit completion event
    io.emit('recording-processing-complete', {
      recordingId,
      projectId,
      status: 'ready',
      tracks: result.trackIds.length,
      duration: result.duration,
      processingJobId: result.processingJobId,
    });

    // ✅ WAVEFORM GENERATION: Now handled in real-time during recording!
    // Waveforms are generated on client-side (Web Audio API) and uploaded as chunks
    // RecordingProcessorService.finalizeWaveforms() concatenates chunks after processing
    console.log('\n🎵 Waveforms will be finalized from real-time chunks (no post-processing needed)');

    console.log('\n╔═══════════════════════════════════════════════════════════╗');
    console.log('║   ✅ RECORDING PROCESSING JOB COMPLETE                   ║');
    console.log('╚═══════════════════════════════════════════════════════════╝\n');

    return {
      success: true,
      recordingId,
      tracks: result.trackIds.length,
      duration: result.duration,
      processingJobId: result.processingJobId,
    };
  } catch (error) {
    console.error('\n╔═══════════════════════════════════════════════════════════╗');
    console.error('║   ❌ RECORDING PROCESSING JOB FAILED                     ║');
    console.error('╚═══════════════════════════════════════════════════════════╝');
    console.error('Error:', error);

    // Note: Recording status is already updated by processRecording on error
    // ProcessingJob is also marked as failed

    // Emit error event
    io.emit('recording-processing-error', {
      recordingId,
      projectId,
      error: error instanceof Error ? error.message : 'Unknown error',
      attempt: job.attemptsMade + 1,
      maxAttempts: 3,
    });

    // Rethrow for Bull to handle retry
    throw error;
  }
});

// Event handlers
recordingProcessingQueue.on('completed', (job, result) => {
  console.log(`✅ Recording processing job completed: ${job.id}`);
  console.log(`   Recording ID: ${job.data.recordingId}`);
  console.log(`   Result: ${JSON.stringify(result)}`);
});

recordingProcessingQueue.on('failed', (job, err) => {
  console.error(`❌ Recording processing job failed: ${job?.id}`);
  console.error(`   Recording ID: ${job?.data.recordingId}`);
  console.error(`   Attempt: ${job?.attemptsMade}/${job?.opts.attempts}`);
  console.error(`   Error: ${err.message}`);

  // If max attempts reached, mark as permanently failed
  if (job && job.attemptsMade >= (job.opts.attempts || 3)) {
    console.error(`🚫 Max attempts reached for recording: ${job.data.recordingId}`);
  }
});

recordingProcessingQueue.on('stalled', (job) => {
  console.warn(`⚠️  Recording processing job stalled: ${job.id}`);
  console.warn(`   Recording ID: ${job.data.recordingId}`);
});

// ✅ PHASE 2: Simplified helper function - only needs recordingId and projectId
export async function addRecordingProcessingJob(
  recordingId: string,
  projectId: string
): Promise<void> {
  console.log(`\n📋 Queuing recording processing job:`);
  console.log(`   Recording ID: ${recordingId}`);
  console.log(`   Project ID: ${projectId}`);

  await recordingProcessingQueue.add({
    recordingId,
    projectId,
  });

  // Get queue position
  const waitingJobs = await recordingProcessingQueue.getWaiting();
  const queuePosition = waitingJobs.length;

  console.log(`✅ Job queued`);
  console.log(`   Queue position: ${queuePosition > 0 ? queuePosition : 'Processing now'}`);

  // Emit queue position to frontend
  const io = getIO();
  io.emit('queue-position-update', {
    recordingId,
    position: queuePosition,
    queueType: 'recording-processing',
    status: queuePosition > 0
      ? `Processing queued - Position #${queuePosition}`
      : 'Processing started',
  });
}

// Export queue for monitoring
export default recordingProcessingQueue;
