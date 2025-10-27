import Queue from 'bull';
import { TranscriptionService } from '../services/transcriptionService';
import { Recording } from '../models/Project';
import { Transcript } from '../models/Transcript';
import { getIO } from '../services/socketService';
import path from 'path';

export const transcriptionQueue = new Queue('transcription', {
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
  },
});

interface TranscriptionJobData {
  recordingId: string;
  audioPath: string;
  language?: string;
}

// Process transcription jobs
transcriptionQueue.process(async (job) => {
  const { recordingId, audioPath, language }: TranscriptionJobData = job.data;

  console.log(`\n🎤 ========================================`);
  console.log(`   TRANSCRIPTION JOB STARTED`);
  console.log(`   Recording ID: ${recordingId}`);
  console.log(`   Audio Path: ${audioPath}`);
  console.log(`========================================\n`);

  const io = getIO();

  // Set up timeout protection (15 minutes for transcription)
  const TRANSCRIPTION_TIMEOUT = 15 * 60 * 1000; // 15 minutes
  let timeoutId: NodeJS.Timeout;
  let timedOut = false;

  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      reject(new Error('Transcription timed out after 15 minutes. The audio file may be too long or the service is overloaded.'));
    }, TRANSCRIPTION_TIMEOUT);
  });

  try {
    // Backend progress emissions DISABLED - transcription service will handle all progress updates
    // This allows Whisper service to emit granular progress (5%, 15%, 25%, etc.) without interference

    console.log(`🎙️  Initializing transcription job for recording ${recordingId}`);

    // Update recording status to processing (no progress emission)
    await Recording.findByIdAndUpdate(recordingId, {
      transcriptStatus: 'processing',
    });
    console.log(`✅ Recording status updated to processing`);

    // Prepare to call Whisper service
    console.log(`🎙️  Calling Whisper transcription service...`);

    // PROGRESS: 30-70% - Transcribing audio (this is the longest step)
    const startTime = Date.now();

    // Race between transcription and timeout
    const transcript = await Promise.race([
      TranscriptionService.transcribeAudio(
        audioPath,
        language,
        recordingId // Pass recording ID for real-time progress tracking
      ),
      timeoutPromise
    ]) as any;

    // Clear timeout if transcription succeeded
    clearTimeout(timeoutId!);
    const transcriptionTime = ((Date.now() - startTime) / 1000).toFixed(2);

    // Transcription received from Whisper service (no progress emission)
    console.log(`✅ Transcription received from Whisper!`);
    console.log(`   Language: ${transcript.language}`);
    console.log(`   Words: ${transcript.words.length}`);
    console.log(`   Full text length: ${transcript.fullText.length} characters`);
    console.log(`   Transcription time: ${transcriptionTime}s`);

    // Saving to database (no progress emission)
    console.log(`💾 Creating separate Transcript document...`);

    // Check if transcript already exists for this recording (e.g., from a retry)
    let transcriptDoc = await Transcript.findOne({ recordingId });

    if (transcriptDoc) {
      // Update existing transcript
      console.log(`📝 Updating existing transcript document`);
      transcriptDoc.language = transcript.language;
      transcriptDoc.words = transcript.words;
      transcriptDoc.fullText = transcript.fullText;
      transcriptDoc.duration = transcript.duration;
      transcriptDoc.generatedAt = new Date();
      await transcriptDoc.save();
    } else {
      // Create new transcript document
      console.log(`📝 Creating new transcript document`);
      transcriptDoc = await Transcript.create({
        recordingId,
        language: transcript.language,
        words: transcript.words,
        fullText: transcript.fullText,
        duration: transcript.duration,
        translations: [],
        generatedAt: new Date(),
      });
    }

    console.log(`✅ Transcript document saved with ID: ${transcriptDoc._id}`);

    // Update recording with transcript reference AND inline transcript data
    console.log(`📝 Linking transcript to recording...`);
    const recording = await Recording.findByIdAndUpdate(
      recordingId,
      {
        transcriptId: transcriptDoc._id,
        transcriptStatus: 'completed',
        // ALSO save transcript data inline for "Made for You" viewer
        transcript: {
          language: transcript.language,
          words: transcript.words,
          fullText: transcript.fullText,
          duration: transcript.duration,
          generatedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!recording) {
      throw new Error(`Recording not found: ${recordingId}`);
    }

    console.log(`✅ Recording updated with transcriptId reference AND inline transcript data`);
    console.log(`✅ Transcript saved successfully!`);

    // Emit final completion event
    console.log(`📡 Emitting WebSocket event: transcript-complete`);
    io.emit('transcript-complete', {
      recordingId: String(recording._id),
      transcriptId: String(transcriptDoc._id),
      transcript: {
        id: String(transcriptDoc._id),
        recordingId: String(transcriptDoc.recordingId),
        language: transcriptDoc.language,
        words: transcriptDoc.words,
        fullText: transcriptDoc.fullText,
        duration: transcriptDoc.duration,
        translations: transcriptDoc.translations,
        generatedAt: transcriptDoc.generatedAt,
      },
      progress: 100,
      status: 'Transcription completed successfully!',
    });

    console.log(`\n🎉 ========================================`);
    console.log(`   TRANSCRIPTION COMPLETED`);
    console.log(`   Recording: ${recording.name}`);
    console.log(`   Words: ${transcript.words.length}`);
    console.log(`   Language: ${transcript.language}`);
    console.log(`   Total time: ${transcriptionTime}s`);
    console.log(`========================================\n`);

    return {
      success: true,
      recordingId: recording._id,
      wordCount: transcript.words.length,
      transcriptionTime,
    };
  } catch (error: any) {
    // Clear timeout if it exists
    if (timeoutId!) clearTimeout(timeoutId!);

    console.error(`\n❌ ========================================`);
    console.error(`   TRANSCRIPTION FAILED`);
    console.error(`   Recording ID: ${recordingId}`);
    console.error(`   Error: ${error.message}`);
    console.error(`   Stack: ${error.stack}`);
    console.error(`========================================\n`);

    // Update recording status to error
    await Recording.findByIdAndUpdate(recordingId, {
      transcriptStatus: 'error',
    });

    // Emit error event via WebSocket with better timeout messaging
    const errorMessage = timedOut
      ? 'Transcription timed out. The audio may be too long. Please try a shorter clip.'
      : error.message;

    io.emit('transcript-error', {
      recordingId,
      error: errorMessage,
      progress: 0,
      status: `Transcription failed: ${errorMessage}`,
      timedOut,
    });

    throw error;
  }
});

// Event handlers for monitoring
transcriptionQueue.on('completed', async (job, result) => {
  console.log(`✅ Transcription job ${job.id} completed:`, result);

  // Broadcast updated queue positions to all waiting jobs
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

transcriptionQueue.on('failed', async (job, err) => {
  console.error(`❌ Transcription job ${job?.id} failed:`, err.message);

  // Broadcast updated queue positions to all waiting jobs
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

transcriptionQueue.on('stalled', (job) => {
  console.warn(`⚠️  Transcription job ${job.id} stalled`);
});

transcriptionQueue.on('active', async (job) => {
  console.log(`🔄 Transcription job ${job.id} started processing`);

  // Broadcast updated queue positions (this job is no longer in waiting)
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();
});

/**
 * Add a transcription job to the queue
 * @param recordingId - MongoDB recording ID
 * @param audioPath - Absolute path to the audio file
 * @param language - Optional language code (auto-detect if not provided)
 */
export async function addTranscriptionJob(
  recordingId: string,
  audioPath: string,
  language?: string
) {
  console.log(`\n📝 Adding transcription job to queue...`);
  console.log(`   Recording ID: ${recordingId}`);
  console.log(`   Audio Path: ${audioPath}`);
  console.log(`   Language: ${language || 'auto-detect'}`);

  const job = await transcriptionQueue.add(
    {
      recordingId,
      audioPath,
      language,
    },
    {
      attempts: 3, // Retry up to 3 times on failure
      backoff: {
        type: 'exponential',
        delay: 10000, // Start with 10 second delay
      },
      timeout: 600000, // 10 minute timeout
    }
  );

  console.log(`✅ Transcription job added: ${job.id}\n`);

  // Broadcast queue positions to all waiting jobs (including this new job)
  const { QueueManagementService } = await import('../services/queueManagementService');
  await QueueManagementService.broadcastQueuePositions();

  // Also send immediate position update for this specific job
  const position = await QueueManagementService.getTranscriptionQueuePosition(recordingId);
  if (position) {
    const { getIO } = await import('../services/socketService');
    const io = getIO();
    io.emit('queue-position-update', {
      recordingId,
      position,
      queueType: 'transcription',
      status: `Queued - Position #${position}`,
    });
    console.log(`📡 Initial queue position sent for recording ${recordingId}: #${position}`);
  }

  return job;
}

/**
 * Get transcription job status
 * @param jobId - Bull job ID
 */
export async function getTranscriptionJobStatus(jobId: string) {
  const job = await transcriptionQueue.getJob(jobId);

  if (!job) {
    return null;
  }

  const state = await job.getState();
  const progress = job.progress();

  return {
    id: job.id,
    state,
    progress,
    data: job.data,
    result: job.returnvalue,
    failedReason: job.failedReason,
  };
}

/**
 * Clear all completed transcription jobs
 */
export async function clearCompletedTranscriptionJobs() {
  await transcriptionQueue.clean(1000, 'completed');
  console.log('✅ Cleared completed transcription jobs');
}

/**
 * Clear all failed transcription jobs
 */
export async function clearFailedTranscriptionJobs() {
  await transcriptionQueue.clean(1000, 'failed');
  console.log('✅ Cleared failed transcription jobs');
}
