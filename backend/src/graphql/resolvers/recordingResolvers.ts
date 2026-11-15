import { GraphQLError } from 'graphql';
import mongoose, { Document } from 'mongoose';
import { Project, Recording } from '../../models/Project';
import { Track } from '../../models/Track';
import { Transcript } from '../../models/Transcript';
import { GraphQLContext } from '../context';
import { logger } from '../../utils/logger';

interface UpdateRecordingInput {
  name?: string;
  thumbnail?: string;
}

function requireAuth(context: GraphQLContext): void {
  if (!context.user) {
    throw new GraphQLError('Authentication required', {
      extensions: { code: 'UNAUTHENTICATED' },
    });
  }
}

// Create real Track documents (Track collection) for an uploaded file and queue
// the appropriate post-upload jobs, returning the track ids. Real Track docs are
// required so the audio-extraction/waveform workers can findById, set url/
// duration/status, and emit progress (embedded tracks broke all of that).
export const recordingResolvers = {
  Query: {
    recording: async (_: unknown, { id }: { id: string }, context: GraphQLContext) => {
      requireAuth(context);
      const recording = await Recording.findById(id);
      if (!recording) {
        throw new GraphQLError('Recording not found', { extensions: { code: 'NOT_FOUND' } });
      }
      const project = await Project.findOne({ _id: recording.projectId, userId: context.user!.userId });
      if (!project) {
        throw new GraphQLError('Unauthorized', { extensions: { code: 'FORBIDDEN' } });
      }
      return recording;
    },
  },

  Mutation: {
    updateRecording: async (_: unknown, { id, input }: { id: string; input: UpdateRecordingInput }, context: GraphQLContext) => {
      requireAuth(context);
      const recording = await Recording.findById(id);
      if (!recording) {
        throw new GraphQLError('Recording not found', { extensions: { code: 'NOT_FOUND' } });
      }
      const project = await Project.findOne({ _id: recording.projectId, userId: context.user!.userId });
      if (!project) {
        throw new GraphQLError('Unauthorized', { extensions: { code: 'FORBIDDEN' } });
      }
      if (input.name !== undefined) recording.name = input.name;
      if (input.thumbnail !== undefined) recording.thumbnail = input.thumbnail;
      await recording.save();
      return { success: true, message: 'Recording updated successfully', recording };
    },

    moveRecording: async (_: unknown, { recordingId, targetProjectId }: { recordingId: string; targetProjectId: string }, context: GraphQLContext) => {
      requireAuth(context);
      const recording = await Recording.findById(recordingId);
      if (!recording) {
        throw new GraphQLError('Recording not found', { extensions: { code: 'NOT_FOUND' } });
      }
      const sourceProject = await Project.findOne({ _id: recording.projectId, userId: context.user!.userId });
      if (!sourceProject) {
        throw new GraphQLError('Unauthorized - Source project not found', { extensions: { code: 'FORBIDDEN' } });
      }
      const targetProject = await Project.findOne({ _id: targetProjectId, userId: context.user!.userId });
      if (!targetProject) {
        throw new GraphQLError('Unauthorized - Target project not found', { extensions: { code: 'FORBIDDEN' } });
      }

      sourceProject.recordings = sourceProject.recordings.filter((id) => String(id) !== recordingId);
      await sourceProject.save();

      const targetRecordingId = new mongoose.Types.ObjectId(recordingId);
      if (!targetProject.recordings.some((id) => String(id) === recordingId)) {
        targetProject.recordings.push(targetRecordingId);
      }
      await targetProject.save();

      recording.projectId = new mongoose.Types.ObjectId(targetProjectId);
      await recording.save();

      return { success: true, message: 'Recording moved successfully', recording };
    },

    retryRecordingProcessing: async (_: unknown, { recordingId }: { recordingId: string }, context: GraphQLContext) => {
      requireAuth(context);
      const recording = await Recording.findById(recordingId);
      if (!recording) {
        throw new GraphQLError('Recording not found', { extensions: { code: 'NOT_FOUND' } });
      }
      const project = await Project.findOne({ _id: recording.projectId, userId: context.user!.userId });
      if (!project) {
        throw new GraphQLError('Unauthorized', { extensions: { code: 'FORBIDDEN' } });
      }
      if (recording.status !== 'error') {
        throw new GraphQLError('Recording is not in error state', {
          extensions: { code: 'BAD_REQUEST', currentStatus: recording.status },
        });
      }
      if (!recording.processingMetadata?.chunkIds) {
        throw new GraphQLError('Cannot retry: Missing processing metadata. Recording may be from older version.', {
          extensions: { code: 'BAD_REQUEST' },
        });
      }

      const metadata = recording.processingMetadata;
      recording.status = 'processing';
      recording.processingMetadata = {
        ...metadata,
        lastAttempt: new Date(),
        attemptCount: (metadata.attemptCount || 0) + 1,
        errorMessage: undefined,
      };
      await recording.save();

      const { addRecordingProcessingJob } = await import('../../queues/recordingProcessingQueue');
      await addRecordingProcessingJob(String(recording._id), String(recording.projectId));

      logger.info('Recording processing retry queued', { recordingId, attempt: recording.processingMetadata.attemptCount });

      return {
        success: true,
        message: `Processing retry initiated (Attempt ${recording.processingMetadata.attemptCount}).`,
        recording,
      };
    },
  },

  Recording: {
    id: (parent: Document) => String(parent._id),
    projectId: (parent: Document & { projectId: unknown }) => String(parent.projectId),
    sessionId: (parent: Document & { sessionId?: unknown }) =>
      parent.sessionId ? String(parent.sessionId) : null,
    // thumbnail stores an R2 s3Key; expose it as a servable stream path
    // (R2 isn't public). null → frontend falls back to a generated cover.
    thumbnail: (parent: Document & { thumbnail?: string }) =>
      parent.thumbnail ? `/api/stream/thumbnail/${String(parent._id)}` : null,
    transcriptId: (parent: Document & { transcriptId?: unknown }) =>
      parent.transcriptId ? String(parent.transcriptId) : null,
    tracks: async (parent: Document & { trackIds?: unknown[]; tracks?: unknown[] }) => {
      try {
        if (parent.trackIds && parent.trackIds.length > 0) {
          const tracks = await Track.find({ recordingId: parent._id, status: { $ne: 'error' } })
            .sort({ displayOrder: 1, createdAt: 1 })
            .lean();
          return tracks.map((track) => ({
            id: String(track._id),
            name: track.sourceName || track.sourceType,
            type: track.type,
            url: track.url,
            duration: track.duration,
            speakerName: track.sourceName,
            waveformData: track.waveformData || [],
            status: track.status,
            hidden: track.hidden || false,
            targetLanguage: track.targetLanguage || null,
            voiceId: track.voiceId || null,
          }));
        }
        return Array.isArray(parent.tracks) ? parent.tracks : [];
      } catch (error) {
        logger.error('Error fetching tracks', error as Error);
        return [];
      }
    },
    transcript: async (parent: Document & { transcript?: unknown; transcriptId?: unknown }) => {
      if (parent.transcript) return parent.transcript;
      if (parent.transcriptId) {
        try {
          return await Transcript.findById(parent.transcriptId) || null;
        } catch (error) {
          logger.error('Error fetching transcript', error as Error);
          return null;
        }
      }
      return null;
    },
    createdAt: (parent: Document & { createdAt?: Date }) =>
      parent.createdAt?.toISOString() || new Date().toISOString(),
    updatedAt: (parent: Document & { updatedAt?: Date }) =>
      parent.updatedAt?.toISOString() || new Date().toISOString(),
  },
};
