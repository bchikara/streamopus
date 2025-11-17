import { GraphQLError } from 'graphql';
import { Chunk } from '../../models/Chunk';
import { GraphQLContext } from '../context';

interface CreateChunkInput {
  chunkId: string;
  recordingId: string;
  tempRecordingId?: string;
  sessionId: string;
  participantId: string;
  sourceId: string;
  s3Bucket: string;
  s3Key: string;
  size: number;
  checksum?: string;
  chunkIndex: number;
  timestamp: number;
  duration: number;
  sourceStartOffset?: number;  // When this source started (ms from recording start)
  sessionStartTime?: number;  // When the session started (absolute timestamp in ms)
  chunkStartTime?: number;  // When this chunk started (absolute timestamp in ms)
  participantJoinTime?: number;  // When this participant joined the session (absolute timestamp in ms)
  sessionOffset?: number;  // Milliseconds from session start to chunk start
  participantOffset?: number;  // Milliseconds from participant join to chunk start
  sourceType: 'camera' | 'screen' | 'mic' | 'system-audio' | 'hdmi' | 'browser';
  streamType: 'video' | 'audio' | 'audio-video';
  uploadStatus: 'pending' | 'uploading' | 'completed' | 'failed';
}

const chunkResolvers = {
  Query: {
    chunk: async (_: any, { id }: { id: string }, context: GraphQLContext) => {
      try {
        const chunk = await Chunk.findById(id);
        if (!chunk) {
          throw new GraphQLError('Chunk not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }
        return chunk;
      } catch (error) {
        console.error('Error fetching chunk:', error);
        throw error;
      }
    },

    chunksByRecording: async (_: any, { recordingId }: { recordingId: string }) => {
      try {
        const chunks = await Chunk.find({
          recordingId,
          deletedAt: null,
        }).sort({ chunkIndex: 1 });
        return chunks;
      } catch (error) {
        console.error('Error fetching chunks by recording:', error);
        throw error;
      }
    },

    chunksBySource: async (
      _: any,
      { recordingId, sourceId }: { recordingId: string; sourceId: string }
    ) => {
      try {
        const chunks = await Chunk.find({
          recordingId,
          sourceId,
          deletedAt: null,
        }).sort({ chunkIndex: 1 });
        return chunks;
      } catch (error) {
        console.error('Error fetching chunks by source:', error);
        throw error;
      }
    },

    unprocessedChunks: async () => {
      try {
        const chunks = await Chunk.find({
          processedAt: null,
          uploadStatus: 'completed',
          isValid: true,
          deletedAt: null,
        });
        return chunks;
      } catch (error) {
        console.error('Error fetching unprocessed chunks:', error);
        throw error;
      }
    },

    chunksForCleanup: async () => {
      try {
        const chunks = await Chunk.find({
          deletedAt: null,
          scheduledDeletionAt: { $lte: new Date() },
        });
        return chunks;
      } catch (error) {
        console.error('Error fetching chunks for cleanup:', error);
        throw error;
      }
    },
  },

  Mutation: {
    createChunk: async (_: any, { input }: { input: CreateChunkInput }, context: GraphQLContext) => {
      try {
        console.log('[ChunkResolver] Creating chunk:', {
          chunkId: input.chunkId,
          recordingId: input.recordingId,
          sourceId: input.sourceId,
          size: input.size,
          sourceStartOffset: input.sourceStartOffset || 0,
          sessionOffset: input.sessionOffset,
          participantOffset: input.participantOffset,
        });

        // Check if chunk already exists (prevent duplicates)
        const existing = await Chunk.findOne({ s3Key: input.s3Key });
        if (existing) {
          console.log('[ChunkResolver] Chunk already exists:', existing._id);
          return {
            success: true,
            message: 'Chunk already exists',
            chunk: existing,
          };
        }

        // Create new chunk
        const chunk = new Chunk({
          recordingId: input.recordingId,
          tempRecordingId: input.tempRecordingId, // Store temporary recording ID for exact matching
          sessionId: input.sessionId,
          participantId: input.participantId,
          sourceId: input.sourceId,
          s3Bucket: input.s3Bucket,
          s3Key: input.s3Key,
          size: input.size,
          checksum: input.checksum,
          chunkIndex: input.chunkIndex,
          timestamp: input.timestamp,
          duration: input.duration,
          sourceStartOffset: input.sourceStartOffset || 0, // Store source start offset for editor sync
          // Session-based timing fields
          sessionStartTime: input.sessionStartTime,
          chunkStartTime: input.chunkStartTime,
          participantJoinTime: input.participantJoinTime,
          sessionOffset: input.sessionOffset,
          participantOffset: input.participantOffset,
          sourceType: input.sourceType,
          streamType: input.streamType,
          uploadStatus: input.uploadStatus,
          uploadedAt: new Date(),
          uploadRetryCount: 0,
          isValid: true,
          retentionPolicy: 'delete-after-processing', // Default policy
        });

        await chunk.save();

        console.log('[ChunkResolver] ✅ Chunk created:', chunk._id);

        // Add to chunk upload queue for tracking
        try {
          const { chunkUploadQueue } = await import('../../queues/chunkUploadQueue');
          await chunkUploadQueue.add('track-chunk', {
            recordingId: input.recordingId, // Temporary recordingId from frontend
            chunkId: input.chunkId,
            sessionId: input.sessionId,
            participantId: input.participantId,
            sourceId: input.sourceId,
            chunkIndex: input.chunkIndex,
            streamType: input.streamType,
          });
          console.log('[ChunkResolver] ✅ Chunk tracking job queued');
        } catch (queueError) {
          console.error('[ChunkResolver] Failed to queue chunk tracking:', queueError);
          // Don't fail the mutation if queue fails - chunk is already saved
        }

        return {
          success: true,
          message: 'Chunk created successfully',
          chunk,
        };
      } catch (error) {
        console.error('[ChunkResolver] Failed to create chunk:', error);
        throw new GraphQLError('Failed to create chunk', {
          extensions: {
            code: 'INTERNAL_SERVER_ERROR',
            error: error instanceof Error ? error.message : 'Unknown error',
          },
        });
      }
    },

    markChunkAsProcessed: async (
      _: any,
      { chunkId, trackId }: { chunkId: string; trackId: string },
      context: GraphQLContext
    ) => {
      try {
        const chunk = await Chunk.findById(chunkId);
        if (!chunk) {
          throw new GraphQLError('Chunk not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        await chunk.markAsProcessed(trackId as any);

        return {
          success: true,
          message: 'Chunk marked as processed',
          chunk,
        };
      } catch (error) {
        console.error('[ChunkResolver] Failed to mark chunk as processed:', error);
        throw error;
      }
    },

    deleteChunk: async (_: any, { chunkId }: { chunkId: string }, context: GraphQLContext) => {
      try {
        const chunk = await Chunk.findById(chunkId);
        if (!chunk) {
          throw new GraphQLError('Chunk not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        await chunk.softDelete();

        return {
          success: true,
          message: 'Chunk deleted',
          chunk,
        };
      } catch (error) {
        console.error('[ChunkResolver] Failed to delete chunk:', error);
        throw error;
      }
    },
  },
};

export default chunkResolvers;
