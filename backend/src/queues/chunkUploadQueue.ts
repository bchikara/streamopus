import Queue from 'bull';
import Redis from 'ioredis';
import { logger } from '../utils/logger';
import type { ChunkUploadJob } from '../types/jobs';

export type { ChunkUploadJob } from '../types/jobs';

const REDIS_HOST = process.env.REDIS_HOST || 'localhost';
const REDIS_PORT = parseInt(process.env.REDIS_PORT || '6379');
const CHUNK_TRACKING_TTL_SECONDS = 3600;

const redis = new Redis({ host: REDIS_HOST, port: REDIS_PORT });

export const chunkUploadQueue = new Queue('chunk-upload', {
  redis: { host: REDIS_HOST, port: REDIS_PORT },
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: true,
    removeOnFail: false,
  },
});


chunkUploadQueue.process('track-chunk', async (job) => {
  const { recordingId, chunkId, sourceId, chunkIndex, streamType } = job.data;

  const countKey = `recording:${recordingId}:chunk-count`;
  const metadataKey = `recording:${recordingId}:chunk-metadata`;

  const chunkCount = await redis.incr(countKey);
  await redis.expire(countKey, CHUNK_TRACKING_TTL_SECONDS);

  await redis.hset(metadataKey, chunkId, JSON.stringify({
    chunkIndex, sourceId, streamType, uploadedAt: Date.now(),
  }));
  await redis.expire(metadataKey, CHUNK_TRACKING_TTL_SECONDS);

  logger.debug('Chunk tracked', { recordingId, chunkId, chunkCount });

  return { recordingId, chunkCount, chunkId };
});

export async function getChunkCount(recordingId: string): Promise<number> {
  const count = await redis.get(`recording:${recordingId}:chunk-count`);
  return parseInt(count || '0');
}

export async function getChunkMetadata(recordingId: string): Promise<Record<string, unknown>> {
  const metadata = await redis.hgetall(`recording:${recordingId}:chunk-metadata`);
  const parsed: Record<string, unknown> = {};
  for (const [chunkId, data] of Object.entries(metadata)) {
    parsed[chunkId] = JSON.parse(data);
  }
  return parsed;
}

export async function clearRecordingTracking(recordingId: string): Promise<void> {
  await redis.del(
    `recording:${recordingId}:chunk-count`,
    `recording:${recordingId}:chunk-metadata`
  );
  logger.debug('Cleared chunk tracking', { recordingId });
}

chunkUploadQueue.on('failed', (job, err) => {
  logger.error('Chunk upload job failed', { jobId: job?.id, error: err.message });
});

chunkUploadQueue.on('completed', (job, result) => {
  logger.debug('Chunk upload job completed', { jobId: job.id, result });
});

logger.info('Chunk upload queue initialized');
