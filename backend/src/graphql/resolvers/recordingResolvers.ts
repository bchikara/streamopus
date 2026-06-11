import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { GraphQLError } from 'graphql';
import mongoose, { Document } from 'mongoose';
import { Project, Recording } from '../../models/Project';
import { Track } from '../../models/Track';
import { Transcript } from '../../models/Transcript';
import { GraphQLContext } from '../context';
import { audioExtractionQueue } from '../../queues/audioExtractionQueue';
import { logger } from '../../utils/logger';

interface UploadFileInput {
  projectId: string;
  name?: string;
  fileName: string;
  fileUrl: string;
  fileType: string;
  duration: number;
  speakerCount: number;
  speakerName?: string;
}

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

interface TrackInit {
  id: string;
  name: string;
  type: string;
  url: string;
  duration: number;
  status: string;
  hidden?: boolean;
  speakerName?: string;
}

async function buildTracksForUpload(input: UploadFileInput): Promise<TrackInit[]> {
  const tracks: TrackInit[] = [];
  const recordingName = input.name || input.fileName;
  const isVideo = input.fileType.startsWith('video');
  const isAudio = input.fileType.startsWith('audio');

  if (isVideo) {
    const audioFileName = `${recordingName.replace(/\.[^/.]+$/, '')}.mp3`;
    tracks.push({ id: uuidv4(), name: input.fileName, type: 'video', url: input.fileUrl, duration: input.duration || 0, status: 'ready', hidden: true });
    tracks.push({ id: uuidv4(), name: audioFileName, type: 'audio', url: '', duration: 0, status: 'processing' });
  } else if (isAudio) {
    for (let i = 0; i < input.speakerCount; i++) {
      const speakerLabel = input.speakerName || `Speaker ${i + 1}`;
      tracks.push({ id: uuidv4(), name: speakerLabel, type: 'audio', url: input.fileUrl, duration: input.duration, speakerName: speakerLabel, status: 'ready' });
    }
  } else {
    tracks.push({ id: uuidv4(), name: input.fileName, type: 'video', url: input.fileUrl, duration: input.duration, status: 'ready' });
  }

  return tracks;
}

async function queuePostUploadJobs(
  input: UploadFileInput,
  recording: { _id: unknown },
  tracks: TrackInit[]
): Promise<void> {
  const isVideo = input.fileType.startsWith('video');
  const isAudio = input.fileType.startsWith('audio');

  if (isVideo) {
    const audioTrack = tracks[1];
    await audioExtractionQueue.add({
      recordingId: String(recording._id),
      videoFilePath: path.join(process.cwd(), input.fileUrl),
      recordingName: input.name || input.fileName,
      trackId: audioTrack.id,
    });
  }

  if (isAudio) {
    const { waveformQueue } = await import('../../queues/waveformQueue');
    const { getIO } = await import('../../services/socketService');
    const io = getIO();

    for (const track of tracks) {
      const job = await waveformQueue.add({
        recordingId: String(recording._id),
        trackId: track.id,
        audioFilePath: path.join(process.cwd(), input.fileUrl),
      });
      const waiting = await waveformQueue.getWaiting();
      const position = waiting.findIndex((j) => j.id === job.id) + 1;
      if (position > 0) {
        io.emit('queue-position-update', {
          recordingId: String(recording._id),
          trackId: track.id,
          position,
          queueType: 'waveform',
          status: `Waveform generation queued - Position #${position}`,
        });
      }
    }
  }
}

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
    uploadFile: async (_: unknown, { input }: { input: UploadFileInput }, context: GraphQLContext) => {
      requireAuth(context);
      const project = await Project.findOne({ _id: input.projectId, userId: context.user!.userId });
      if (!project) {
        throw new GraphQLError('Project not found', { extensions: { code: 'NOT_FOUND' } });
      }

      const tracks = await buildTracksForUpload(input);
      const recording = new Recording({
        projectId: input.projectId,
        name: input.fileName,
        duration: input.duration,
        videoUrl: input.fileType.startsWith('video') ? input.fileUrl : undefined,
        tracks,
        status: 'ready',
      });
      await recording.save();

      project.recordings.push(recording._id as mongoose.Types.ObjectId);
      await project.save();

      await queuePostUploadJobs(input, recording, tracks);

      return { success: true, message: 'File uploaded successfully', recording };
    },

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
