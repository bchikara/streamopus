import { S3Client, ListObjectsV2Command, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { Recording } from '../models/Project';

// Initialize S3 client for R2/S3
const s3Client = new S3Client({
  region: 'us-east-1', // Use standard region for R2 (not 'auto')
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  },
  forcePathStyle: true, // Required for Cloudflare R2
});

const BUCKET_NAME = process.env.R2_BUCKET_NAME || 'opus-recordings';

export class ChunkCleanupService {
  /**
   * Find orphaned chunks (chunks that exist in R2 but have no associated Recording)
   * This should be run periodically (e.g., daily) to clean up abandoned uploads
   */
  static async findOrphanedChunks(): Promise<string[]> {
    console.log('\n╔═══════════════════════════════════════════════════════════╗');
    console.log('║   🔍 SEARCHING FOR ORPHANED CHUNKS                       ║');
    console.log('╚═══════════════════════════════════════════════════════════╝');

    try {
      // List all chunks in R2
      const listCommand = new ListObjectsV2Command({
        Bucket: BUCKET_NAME,
        Prefix: 'recordings/',
      });

      const response = await s3Client.send(listCommand);
      const allChunks = response.Contents || [];

      console.log(`📋 Found ${allChunks.length} chunks in R2`);

      // Get all recordings with their chunk IDs
      const recordings = await Recording.find({}, 'chunkIds').lean();
      const validChunkIds = new Set<string>();

      // Note: This assumes chunkIds are stored in Recording model
      // Since current schema doesn't have chunkIds, we'll need to add it
      // For now, we'll mark chunks older than 7 days without recording as orphaned

      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

      const orphanedChunks: string[] = [];

      for (const chunk of allChunks) {
        if (!chunk.Key || !chunk.LastModified) continue;

        // Check if chunk is older than 7 days
        if (chunk.LastModified < sevenDaysAgo) {
          // Extract chunk ID from key: recordings/{participantId}/{streamType}/{chunkId}.webm
          const chunkId = chunk.Key.split('/').pop()?.replace('.webm', '');

          if (chunkId) {
            // TODO: Check if chunk ID exists in any recording
            // For now, mark old chunks as potentially orphaned
            orphanedChunks.push(chunk.Key);
          }
        }
      }

      console.log(`⚠️  Found ${orphanedChunks.length} potentially orphaned chunks (>7 days old)`);
      return orphanedChunks;
    } catch (error) {
      console.error('❌ Failed to find orphaned chunks:', error);
      throw error;
    }
  }

  /**
   * Delete specific chunks from R2
   */
  static async deleteChunks(chunkKeys: string[]): Promise<number> {
    console.log(`\n🗑️  Deleting ${chunkKeys.length} chunks from R2...`);

    let deletedCount = 0;

    for (const key of chunkKeys) {
      try {
        const deleteCommand = new DeleteObjectCommand({
          Bucket: BUCKET_NAME,
          Key: key,
        });

        await s3Client.send(deleteCommand);
        deletedCount++;

        if (deletedCount % 10 === 0) {
          console.log(`   Progress: ${deletedCount}/${chunkKeys.length}`);
        }
      } catch (error) {
        console.error(`⚠️  Failed to delete chunk: ${key}`, error);
      }
    }

    console.log(`✅ Deleted ${deletedCount}/${chunkKeys.length} chunks`);
    return deletedCount;
  }

  /**
   * Clean up chunks for a specific recording after processing
   */
  static async cleanupRecordingChunks(
    recordingId: string,
    participantId: string,
    streamType: string
  ): Promise<void> {
    console.log(`\n🧹 Cleaning up chunks for recording: ${recordingId}`);

    try {
      // List chunks for this recording
      const prefix = `recordings/${participantId}/${streamType}/`;
      const listCommand = new ListObjectsV2Command({
        Bucket: BUCKET_NAME,
        Prefix: prefix,
      });

      const response = await s3Client.send(listCommand);
      const chunks = response.Contents || [];

      console.log(`   Found ${chunks.length} chunks to delete`);

      // Delete all chunks
      for (const chunk of chunks) {
        if (!chunk.Key) continue;

        try {
          const deleteCommand = new DeleteObjectCommand({
            Bucket: BUCKET_NAME,
            Key: chunk.Key,
          });

          await s3Client.send(deleteCommand);
        } catch (error) {
          console.error(`⚠️  Failed to delete chunk: ${chunk.Key}`);
        }
      }

      console.log(`✅ Cleanup complete for recording: ${recordingId}`);
    } catch (error) {
      console.error(`❌ Cleanup failed for recording: ${recordingId}`, error);
      throw error;
    }
  }

  /**
   * Run daily cleanup job
   * Should be scheduled to run once per day
   */
  static async runDailyCleanup(): Promise<void> {
    console.log('\n╔═══════════════════════════════════════════════════════════╗');
    console.log('║   🧹 DAILY CHUNK CLEANUP JOB                             ║');
    console.log('╚═══════════════════════════════════════════════════════════╝');
    console.log(`Started at: ${new Date().toISOString()}`);

    try {
      // Find orphaned chunks
      const orphanedChunks = await this.findOrphanedChunks();

      if (orphanedChunks.length === 0) {
        console.log('✅ No orphaned chunks found');
        return;
      }

      console.log(`\n⚠️  Found ${orphanedChunks.length} orphaned chunks`);
      console.log('   Sample chunks:', orphanedChunks.slice(0, 5));

      // Ask for confirmation in production
      if (process.env.NODE_ENV === 'production') {
        console.log('\n⚠️  PRODUCTION MODE: Skipping automatic deletion');
        console.log('   Run manual cleanup with confirmation to delete orphaned chunks');
        return;
      }

      // Delete orphaned chunks (only in development)
      const deletedCount = await this.deleteChunks(orphanedChunks);

      console.log('\n╔═══════════════════════════════════════════════════════════╗');
      console.log('║   ✅ DAILY CLEANUP COMPLETE                              ║');
      console.log('╚═══════════════════════════════════════════════════════════╝');
      console.log(`Deleted: ${deletedCount} chunks`);
      console.log(`Completed at: ${new Date().toISOString()}`);
    } catch (error) {
      console.error('\n╔═══════════════════════════════════════════════════════════╗');
      console.error('║   ❌ DAILY CLEANUP FAILED                                ║');
      console.error('╚═══════════════════════════════════════════════════════════╝');
      console.error('Error:', error);
      throw error;
    }
  }
}
