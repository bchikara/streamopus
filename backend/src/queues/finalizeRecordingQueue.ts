import Queue from 'bull';
import mongoose from 'mongoose';
import { Chunk } from '../models/Chunk';
import { Recording, Project } from '../models/Project';
import { getIO } from '../services/socketService';
import { addRecordingProcessingJob } from './recordingProcessingQueue';
import { getChunkCount, getChunkMetadata, clearRecordingTracking } from './chunkUploadQueue';

// Create finalize recording queue
export const finalizeRecordingQueue = new Queue('finalize-recording', {
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
  },
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000, // Start with 5s delay
    },
    removeOnComplete: false, // Keep for debugging
    removeOnFail: false,
  },
});

export interface FinalizeRecordingJob {
  tempRecordingId: string; // Frontend's temporary ID (rec_timestamp_random)
  sessionId: string;
  projectId: string;
  participantId: string;
  duration: number; // milliseconds
  name: string;
  expectedChunkCount?: number; // Optional hint from frontend
}

/**
 * Process recording finalization
 * Creates Recording document and links chunks
 */
finalizeRecordingQueue.process('finalize', async (job) => {
  const { tempRecordingId, sessionId, projectId, participantId, duration, name, expectedChunkCount } = job.data;

  console.log('\n╔═══════════════════════════════════════════════════════════╗');
  console.log('║   📋 FINALIZING RECORDING (Queue Pipeline)               ║');
  console.log('╚═══════════════════════════════════════════════════════════╝');
  console.log(`Temp Recording ID: ${tempRecordingId}`);
  console.log(`Session ID: ${sessionId}`);
  console.log(`Project ID: ${projectId}`);
  console.log(`Duration: ${duration}ms (${Math.floor(duration / 1000)}s)`);
  console.log(`Expected Chunks: ${expectedChunkCount || 'unknown'}`);

  const io = getIO();

  try {
    // Emit initial progress
    io.to(`studio:${sessionId}`).emit('recording-finalization-progress', {
      tempRecordingId,
      stage: 'waiting-for-chunks',
      progress: 0,
      message: 'Waiting for all chunks to upload...',
    });

    // Step 1: Wait for chunk documents to be created in MongoDB
    // ✅ NEW: Query by tempRecordingId for exact correlation (no time window needed!)
    console.log(`\n📋 Looking for chunks with tempRecordingId: ${tempRecordingId}`);

    let chunks: any[] = [];
    let retries = 0;
    const maxRetries = 30; // ✅ FIX #13: Increased for distributed recordings with chunk stabilization

    // ✅ FIX #13: Chunk count stabilization for distributed recordings (Riverside.fm pattern)
    let previousChunkCount = 0;
    let stableCountRetries = 0;
    const STABLE_COUNT_THRESHOLD = 3; // Chunk count must be stable for 3 consecutive queries

    // Query function - use tempRecordingId for exact matching
    // ✅ FIX #10: Don't filter by participantId - distributed recordings have multiple participants!
    const queryChunks = async () => {
      return await Chunk.find({
        tempRecordingId, // ✅ Exact match - no time window needed!
        // participantId, // ❌ REMOVED: Distributed recordings have chunks from ALL participants
        sessionId: new mongoose.Types.ObjectId(sessionId),
        recordingId: null, // Only unlinked chunks
        uploadStatus: 'completed',
      }).sort({ chunkIndex: 1 });
    };

    // Retry loop with exponential backoff
    while (retries < maxRetries) {
      chunks = await queryChunks();
      const currentChunkCount = chunks.length;

      console.log(`\n🔍 Attempt ${retries + 1}/${maxRetries}: Found ${currentChunkCount} chunks`);

      // Check Redis tracking data
      const trackedCount = await getChunkCount(tempRecordingId);
      console.log(`📊 Redis tracking shows ${trackedCount} chunks uploaded`);

      // If we found chunks, check if we should proceed
      if (currentChunkCount > 0) {
        // OPTION 1: expectedChunkCount provided (solo recording)
        // Wait until we have at least the expected count
        if (expectedChunkCount && currentChunkCount < expectedChunkCount) {
          console.log(`⏳ Solo recording: Expected ${expectedChunkCount}, have ${currentChunkCount}. Waiting...`);
          previousChunkCount = currentChunkCount;
          stableCountRetries = 0;
        }
        // OPTION 2: expectedChunkCount NOT provided (distributed recording)
        // ✅ FIX #13: Use chunk count stabilization - proceed when count stops changing
        else if (!expectedChunkCount) {
          if (currentChunkCount === previousChunkCount && previousChunkCount > 0) {
            stableCountRetries++;
            console.log(`🔄 Distributed recording: Chunk count stable at ${currentChunkCount} (${stableCountRetries}/${STABLE_COUNT_THRESHOLD} confirmations)`);

            if (stableCountRetries >= STABLE_COUNT_THRESHOLD) {
              console.log(`✅ Chunk count stabilized at ${currentChunkCount} for ${STABLE_COUNT_THRESHOLD} queries. All participants' chunks uploaded.`);
              break;
            }
          } else {
            console.log(`📈 Distributed recording: Chunk count changed ${previousChunkCount} → ${currentChunkCount}. Waiting for stabilization...`);
            previousChunkCount = currentChunkCount;
            stableCountRetries = 0;
          }
        }
        // OPTION 3: expectedChunkCount provided AND met (solo recording)
        else {
          console.log(`✅ Solo recording: Found expected chunks (${currentChunkCount}), proceeding...`);
          break;
        }
      }

      // Update progress
      const progress = Math.min(90, (retries / maxRetries) * 90);
      io.to(`studio:${sessionId}`).emit('recording-finalization-progress', {
        tempRecordingId,
        stage: 'waiting-for-chunks',
        progress,
        message: `Waiting for chunks... (${chunks.length} found, attempt ${retries + 1}/${maxRetries})`,
      });

      // Exponential backoff: 1s, 2s, 4s, 8s, max 10s
      const delay = Math.min(10000, 1000 * Math.pow(2, retries));
      console.log(`⏱️  Waiting ${delay}ms before retry...`);
      await new Promise(resolve => setTimeout(resolve, delay));
      retries++;
    }

    // Final check
    if (chunks.length === 0) {
      console.error('❌ No chunks found after all retries');

      io.to(`studio:${sessionId}`).emit('recording-finalization-failed', {
        tempRecordingId,
        error: 'No chunks found',
      });

      throw new Error(`No chunks found for recording after ${maxRetries} retries`);
    }

    console.log(`\n✅ Found ${chunks.length} chunks in Chunk collection`);

    // Log chunk breakdown
    const chunksBySource = new Map<string, number>();
    chunks.forEach(chunk => {
      const count = chunksBySource.get(chunk.sourceId) || 0;
      chunksBySource.set(chunk.sourceId, count + 1);
    });
    console.log('📊 Chunk breakdown:');
    chunksBySource.forEach((count, sourceId) => {
      console.log(`   ${sourceId}: ${count} chunks`);
    });

    // Optional: Warn if count doesn't match expected
    if (expectedChunkCount && chunks.length !== expectedChunkCount) {
      console.warn(`⚠️  Expected ${expectedChunkCount} chunks but found ${chunks.length}`);
    }

    // Update progress
    io.to(`studio:${sessionId}`).emit('recording-finalization-progress', {
      tempRecordingId,
      stage: 'creating-recording',
      progress: 30,
      message: `Found ${chunks.length} chunks, creating recording...`,
    });

    // Step 2: Create Recording document
    console.log('\n💾 Creating Recording document...');

    const recording = new Recording({
      projectId: new mongoose.Types.ObjectId(projectId),
      sessionId: new mongoose.Types.ObjectId(sessionId),
      tempRecordingId, // ✅ Store for correlation and debugging
      name,
      duration: Math.floor(duration / 1000), // Convert ms to seconds
      status: 'processing', // Will be 'ready' after processing
      transcriptStatus: 'pending',
      tracks: [], // Deprecated - kept for backward compatibility
      trackIds: [], // Will be populated by processing job
      participants: [], // Will be populated by processing job
      recordingStartedAt: new Date(Date.now() - duration),
      recordingEndedAt: new Date(),
    });

    await recording.save();
    const recordingId = (recording._id as any).toString();
    console.log(`✅ Recording created: ${recordingId}`);

    // Update progress
    io.to(`studio:${sessionId}`).emit('recording-finalization-progress', {
      tempRecordingId,
      stage: 'linking-chunks',
      progress: 50,
      message: 'Linking chunks to recording...',
      recordingId: recordingId,
    });

    // Step 3: Link chunks to recording
    console.log('\n🔗 Linking chunks to recording...');

    // ✅ FIX #10: Don't filter by participantId - link ALL chunks with this tempRecordingId!
    const linkResult = await Chunk.updateMany(
      {
        tempRecordingId, // ✅ Exact match using correlation ID
        // participantId, // ❌ REMOVED: Distributed recordings need chunks from ALL participants linked
        sessionId: new mongoose.Types.ObjectId(sessionId),
        recordingId: null, // Only update unlinked chunks
      },
      {
        $set: { recordingId: recording._id }
      }
    );

    console.log(`✅ Linked ${linkResult.modifiedCount} chunks to recording`);
    console.log(`   (Found ${chunks.length}, modified ${linkResult.modifiedCount})`);

    // Verify link was successful
    if (linkResult.modifiedCount === 0) {
      console.warn('⚠️  Warning: No chunks were linked. They may have been linked already.');
    }

    // Update progress
    io.to(`studio:${sessionId}`).emit('recording-finalization-progress', {
      tempRecordingId,
      stage: 'adding-to-project',
      progress: 70,
      message: 'Adding recording to project...',
      recordingId: recordingId,
    });

    // Step 4: Add recording to project
    console.log('\n📁 Adding recording to project...');

    const project = await Project.findById(projectId);
    if (!project) {
      throw new Error(`Project ${projectId} not found`);
    }

    project.recordings.push(recording._id as any);
    await project.save();

    console.log('✅ Recording added to project');

    // Update progress
    io.to(`studio:${sessionId}`).emit('recording-finalization-progress', {
      tempRecordingId,
      stage: 'queuing-processing',
      progress: 90,
      message: 'Queuing for processing...',
      recordingId: recordingId,
    });

    // Step 5: Trigger processing queue
    console.log('\n🚀 Queuing processing job...');

    await addRecordingProcessingJob(
      recordingId,
      projectId.toString()
    );

    console.log('✅ Processing job queued');

    // Step 6: Clean up tracking data
    await clearRecordingTracking(tempRecordingId);

    // Final progress
    io.to(`studio:${sessionId}`).emit('recording-finalization-complete', {
      tempRecordingId,
      recordingId: recordingId,
      chunksLinked: linkResult.modifiedCount,
    });

    console.log('\n╔═══════════════════════════════════════════════════════════╗');
    console.log('║   ✅ RECORDING FINALIZATION COMPLETE                     ║');
    console.log('╚═══════════════════════════════════════════════════════════╝');
    console.log(`Recording ID: ${recordingId}`);
    console.log(`Chunks Linked: ${linkResult.modifiedCount}`);
    console.log(`Status: Queued for processing\n`);

    return {
      recordingId: recordingId,
      chunksLinked: linkResult.modifiedCount,
      chunkCount: chunks.length,
    };

  } catch (error) {
    console.error('\n❌ Finalization failed:', error);

    // Emit failure
    io.to(`studio:${sessionId}`).emit('recording-finalization-failed', {
      tempRecordingId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });

    throw error;
  }
});

/**
 * Add a recording to finalization queue
 */
export async function addFinalizeRecordingJob(data: FinalizeRecordingJob): Promise<void> {
  await finalizeRecordingQueue.add('finalize', data, {
    jobId: `finalize-${data.tempRecordingId}`, // Prevent duplicates
  });

  console.log(`✅ Recording finalization queued: ${data.tempRecordingId}`);
}

// Error handler
finalizeRecordingQueue.on('failed', (job, err) => {
  console.error(`❌ [FinalizeRecording] Job ${job.id} failed:`, err.message);
});

// Success handler
finalizeRecordingQueue.on('completed', (job, result) => {
  console.log(`✅ [FinalizeRecording] Job ${job.id} completed:`, result);
});

console.log('✅ Finalize recording queue initialized');
