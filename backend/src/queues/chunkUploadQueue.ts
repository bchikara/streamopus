import Queue from 'bull';
import Redis from 'ioredis';

// Initialize Redis client for tracking
const redis = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379'),
});

// Create chunk upload tracking queue
export const chunkUploadQueue = new Queue('chunk-upload', {
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
  },
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    removeOnComplete: true, // Auto-cleanup completed jobs
    removeOnFail: false,
  },
});

export interface ChunkUploadJob {
  recordingId: string; // Temporary ID from frontend (rec_timestamp_random)
  chunkId: string;
  sessionId: string;
  participantId: string;
  sourceId: string;
  chunkIndex: number;
  streamType: string;
}

/**
 * Process chunk upload tracking
 * Increments counter and stores metadata in Redis
 */
chunkUploadQueue.process('track-chunk', async (job) => {
  const { recordingId, chunkId, sessionId, participantId, sourceId, chunkIndex, streamType } = job.data;

  console.log(`📦 [ChunkUpload] Tracking chunk: ${chunkId}`);
  console.log(`   Recording ID: ${recordingId}`);
  console.log(`   Source: ${sourceId}, Index: ${chunkIndex}`);

  // Key for tracking chunks per recording
  const countKey = `recording:${recordingId}:chunk-count`;
  const metadataKey = `recording:${recordingId}:chunk-metadata`;

  // Increment chunk counter
  const chunkCount = await redis.incr(countKey);
  await redis.expire(countKey, 3600); // 1 hour TTL

  // Store chunk metadata as hash
  await redis.hset(
    metadataKey,
    chunkId,
    JSON.stringify({
      chunkIndex,
      sourceId,
      streamType,
      uploadedAt: Date.now(),
    })
  );
  await redis.expire(metadataKey, 3600); // 1 hour TTL

  console.log(`📊 [ChunkUpload] Recording ${recordingId}: ${chunkCount} chunks uploaded`);

  return {
    recordingId,
    chunkCount,
    chunkId,
  };
});

/**
 * Get chunk count for a recording
 */
export async function getChunkCount(recordingId: string): Promise<number> {
  const countKey = `recording:${recordingId}:chunk-count`;
  const count = await redis.get(countKey);
  return parseInt(count || '0');
}

/**
 * Get chunk metadata for a recording
 */
export async function getChunkMetadata(recordingId: string): Promise<Record<string, any>> {
  const metadataKey = `recording:${recordingId}:chunk-metadata`;
  const metadata = await redis.hgetall(metadataKey);

  const parsed: Record<string, any> = {};
  for (const [chunkId, data] of Object.entries(metadata)) {
    parsed[chunkId] = JSON.parse(data);
  }

  return parsed;
}

/**
 * Clear tracking data for a recording
 */
export async function clearRecordingTracking(recordingId: string): Promise<void> {
  const countKey = `recording:${recordingId}:chunk-count`;
  const metadataKey = `recording:${recordingId}:chunk-metadata`;

  await redis.del(countKey);
  await redis.del(metadataKey);

  console.log(`🧹 [ChunkUpload] Cleared tracking for recording ${recordingId}`);
}

// Error handler
chunkUploadQueue.on('failed', (job, err) => {
  console.error(`❌ [ChunkUpload] Job ${job.id} failed:`, err.message);
});

// Success handler
chunkUploadQueue.on('completed', (job, result) => {
  console.log(`✅ [ChunkUpload] Job ${job.id} completed:`, result);
});

console.log('✅ Chunk upload queue initialized');
