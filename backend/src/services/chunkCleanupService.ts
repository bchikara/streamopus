import { S3Client, ListObjectsV2Command, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { logger } from '../utils/logger';

const s3Client = new S3Client({
  region: 'us-east-1',
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  },
  forcePathStyle: true,
});

const BUCKET_NAME = process.env.R2_BUCKET_NAME || 'opus-recordings';
const ORPHAN_AGE_DAYS = 7;
const LOG_BATCH_SIZE = 10;

export class ChunkCleanupService {
  static async findOrphanedChunks(): Promise<string[]> {
    try {
      const response = await s3Client.send(
        new ListObjectsV2Command({ Bucket: BUCKET_NAME, Prefix: 'recordings/' })
      );
      const allChunks = response.Contents || [];

      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - ORPHAN_AGE_DAYS);

      const orphaned: string[] = [];
      for (const chunk of allChunks) {
        if (!chunk.Key || !chunk.LastModified) continue;
        if (chunk.LastModified < cutoff) {
          orphaned.push(chunk.Key);
        }
      }

      logger.info('Orphaned chunk scan complete', { total: allChunks.length, orphaned: orphaned.length });
      return orphaned;
    } catch (error) {
      logger.error('Failed to find orphaned chunks:', error as Error);
      throw error;
    }
  }

  static async deleteChunks(chunkKeys: string[]): Promise<number> {
    let deletedCount = 0;

    for (const key of chunkKeys) {
      try {
        await s3Client.send(new DeleteObjectCommand({ Bucket: BUCKET_NAME, Key: key }));
        deletedCount++;

        if (deletedCount % LOG_BATCH_SIZE === 0) {
          logger.debug(`Deleted ${deletedCount}/${chunkKeys.length} chunks`);
        }
      } catch (error) {
        logger.warn(`Failed to delete chunk: ${key}`, { error: (error as Error).message });
      }
    }

    return deletedCount;
  }

  static async cleanupRecordingChunks(
    recordingId: string,
    participantId: string,
    streamType: string
  ): Promise<void> {
    try {
      const prefix = `recordings/${participantId}/${streamType}/`;
      const response = await s3Client.send(
        new ListObjectsV2Command({ Bucket: BUCKET_NAME, Prefix: prefix })
      );
      const chunks = response.Contents || [];

      for (const chunk of chunks) {
        if (!chunk.Key) continue;
        try {
          await s3Client.send(new DeleteObjectCommand({ Bucket: BUCKET_NAME, Key: chunk.Key }));
        } catch (error) {
          logger.warn(`Failed to delete chunk ${chunk.Key}`, { error: (error as Error).message });
        }
      }

      logger.info('Chunk cleanup complete', { recordingId, deleted: chunks.length });
    } catch (error) {
      logger.error(`Cleanup failed for recording: ${recordingId}`, error as Error);
      throw error;
    }
  }

  static async runDailyCleanup(): Promise<void> {
    logger.info('Daily chunk cleanup started');
    try {
      const orphanedChunks = await this.findOrphanedChunks();

      if (orphanedChunks.length === 0) {
        logger.info('Daily cleanup: no orphaned chunks found');
        return;
      }

      if (process.env.NODE_ENV === 'production') {
        logger.warn('Daily cleanup: skipping auto-deletion in production', { count: orphanedChunks.length });
        return;
      }

      const deletedCount = await this.deleteChunks(orphanedChunks);
      logger.info('Daily chunk cleanup complete', { deleted: deletedCount, total: orphanedChunks.length });
    } catch (error) {
      logger.error('Daily chunk cleanup failed', error as Error);
      throw error;
    }
  }
}
