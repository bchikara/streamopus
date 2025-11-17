import { GraphQLError } from 'graphql';
import crypto from 'crypto';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { Project, Recording, Edit, Export } from '../../models/Project';
import { Track } from '../../models/Track';
import { Transcript } from '../../models/Transcript';
import Session from '../../models/Session';
import { GraphQLContext } from '../context';
import { AudioExtractionService } from '../../services/audioExtractionService';
import { audioExtractionQueue } from '../../queues/audioExtractionQueue';
import { addTranscriptionJob } from '../../queues/transcriptionQueue';
import { TranslationService } from '../../services/translationService';
import { audioTranslationQueue } from '../../queues/audioTranslationQueue';

interface CreateProjectInput {
  name?: string;
  description?: string;
  sessionId?: string;
}

interface UpdateProjectInput {
  name?: string;
  description?: string;
  thumbnail?: string;
}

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

interface CreateEditInput {
  projectId: string;
  recordingId: string;
  name: string;
  timeline: string;
  duration: number;
}

interface UpdateEditInput {
  name?: string;
  timeline?: string;
  duration?: number;
  thumbnail?: string;
}

interface CreateExportInput {
  projectId: string;
  recordingId: string;
  editId?: string;
  name: string;
  format: string;
  resolution?: string;
}

interface TranslateAudioInput {
  recordingId: string;
  targetLanguage: string;
  voiceId: string;
}

// ✅ PHASE 2: Simplified input - queries Chunk collection instead of passing chunk data
interface CreateStudioRecordingInput {
  sessionId: string;
  projectId: string;
  name: string;
  duration: number;
  participantId: string;
}

const projectResolvers = {
  Query: {
    projects: async (
      _: any,
      { sortBy }: { sortBy?: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      let sortCriteria: any = {};
      switch (sortBy) {
        case 'lastViewed':
          sortCriteria = { lastViewedAt: -1 };
          break;
        case 'lastCreated':
          sortCriteria = { createdAt: -1 };
          break;
        case 'az':
          sortCriteria = { name: 1 };
          break;
        case 'za':
          sortCriteria = { name: -1 };
          break;
        default:
          sortCriteria = { createdAt: -1 };
      }

      const projects = await Project.find({ userId: context.user.userId })
        .sort(sortCriteria)
        .populate('recordings')
        .populate('edits')
        .populate('exports')
        .populate('sessionId');

      return projects;
    },

    project: async (
      _: any,
      { id }: { id: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const project = await Project.findOne({
        _id: id,
        userId: context.user.userId,
      })
        .populate('recordings')
        .populate('edits')
        .populate('exports')
        .populate('sessionId');

      if (!project) {
        throw new GraphQLError('Project not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      // Update lastViewedAt
      project.lastViewedAt = new Date();
      await project.save();

      return project;
    },

    projectBySession: async (
      _: any,
      { sessionId }: { sessionId: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      // ✅ FIX: Use findOneAndUpdate with upsert to prevent race condition
      // If multiple participants join simultaneously, only ONE project will be created
      const project = await Project.findOneAndUpdate(
        {
          sessionId: sessionId,
          userId: context.user.userId,
        },
        {
          $setOnInsert: {
            // These fields only set if creating new document
            userId: context.user.userId,
            sessionId: sessionId,
            name: 'Untitled Studio Recording',
            description: '',
            recordings: [],
            edits: [],
            exports: [],
          },
        },
        {
          upsert: true, // Create if doesn't exist
          new: true, // Return the updated/created document
          setDefaultsOnInsert: true, // Set default values for new document
        }
      )
        .populate('recordings')
        .populate('edits')
        .populate('exports')
        .populate('sessionId');

      console.log(`[ProjectBySession] ${project.isNew ? 'Created' : 'Found'} project for session ${sessionId}:`, project._id);

      return project;
    },

    recording: async (
      _: any,
      { id }: { id: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const recording = await Recording.findById(id);

      if (!recording) {
        throw new GraphQLError('Recording not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      // Verify ownership through project
      const project = await Project.findOne({
        _id: recording.projectId,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Unauthorized', {
          extensions: { code: 'FORBIDDEN' },
        });
      }

      return recording;
    },

    edit: async (
      _: any,
      { id }: { id: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const edit = await Edit.findById(id);

      if (!edit) {
        throw new GraphQLError('Edit not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      // Verify ownership through project
      const project = await Project.findOne({
        _id: edit.projectId,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Unauthorized', {
          extensions: { code: 'FORBIDDEN' },
        });
      }

      return edit;
    },

    projectExports: async (
      _: any,
      { projectId }: { projectId: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const project = await Project.findOne({
        _id: projectId,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Project not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      const exports = await Export.find({ projectId }).sort({ createdAt: -1 });
      return exports;
    },

    queuePositions: async (
      _: any,
      __: any,
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const { QueueManagementService } = await import('../../services/queueManagementService');
      const positions = await QueueManagementService.getAllQueuePositions();
      return positions;
    },
  },

  Mutation: {
    createProject: async (
      _: any,
      { input }: { input: CreateProjectInput },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      try {
        const project = new Project({
          userId: context.user.userId,
          name: input.name || 'Untitled',
          description: input.description || '',
          sessionId: input.sessionId || undefined,
          recordings: [],
          edits: [],
          exports: [],
        });

        await project.save();

        return {
          success: true,
          message: 'Project created successfully',
          project,
        };
      } catch (error: any) {
        throw new GraphQLError(error.message, {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    updateProject: async (
      _: any,
      { id, input }: { id: string; input: UpdateProjectInput },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const project = await Project.findOne({
        _id: id,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Project not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      if (input.name !== undefined) project.name = input.name;
      if (input.description !== undefined) project.description = input.description;
      if (input.thumbnail !== undefined) project.thumbnail = input.thumbnail;

      await project.save();

      return {
        success: true,
        message: 'Project updated successfully',
        project,
      };
    },

    deleteProject: async (
      _: any,
      { id }: { id: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const project = await Project.findOne({
        _id: id,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Project not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      // Nullify projectId in any sessions that reference this project
      await Session.updateMany(
        { projectId: id },
        { $unset: { projectId: 1 } }
      );

      // Delete all associated data
      await Recording.deleteMany({ projectId: id });
      await Edit.deleteMany({ projectId: id });
      await Export.deleteMany({ projectId: id });
      await Project.deleteOne({ _id: id });

      return {
        success: true,
        message: 'Project deleted successfully',
        project: null,
      };
    },

    generateShareLink: async (
      _: any,
      { id }: { id: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const project = await Project.findOne({
        _id: id,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Project not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      const shareToken = crypto.randomBytes(16).toString('hex');
      project.shareLink = shareToken;
      await project.save();

      return {
        success: true,
        message: 'Share link generated successfully',
        project,
      };
    },

    removeShareLink: async (
      _: any,
      { id }: { id: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const project = await Project.findOne({
        _id: id,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Project not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      project.shareLink = undefined;
      await project.save();

      return {
        success: true,
        message: 'Share link removed successfully',
        project,
      };
    },

    retryRecordingProcessing: async (
      _: any,
      { recordingId }: { recordingId: string },
      context: GraphQLContext
    ) => {
      try {
        console.log('\n🔄 Retry recording processing request:', recordingId);

        if (!context.user) {
          throw new GraphQLError('Authentication required', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        // Find recording and verify ownership
        const recording = await Recording.findById(recordingId);
        if (!recording) {
          throw new GraphQLError('Recording not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        const project = await Project.findOne({
          _id: recording.projectId,
          userId: context.user.userId,
        });

        if (!project) {
          throw new GraphQLError('Unauthorized', {
            extensions: { code: 'FORBIDDEN' },
          });
        }

        // Only retry if in error state
        if (recording.status !== 'error') {
          throw new GraphQLError('Recording is not in error state', {
            extensions: {
              code: 'BAD_REQUEST',
              currentStatus: recording.status,
            },
          });
        }

        console.log('✅ Resetting status and retrying...');

        // Check if we have processing metadata for retry
        if (!recording.processingMetadata || !recording.processingMetadata.chunkIds) {
          throw new GraphQLError('Cannot retry: Missing processing metadata. Recording may be from older version.', {
            extensions: { code: 'BAD_REQUEST' },
          });
        }

        const metadata = recording.processingMetadata;

        // Update processing metadata for retry
        recording.status = 'processing';
        recording.processingMetadata = {
          ...metadata,
          lastAttempt: new Date(),
          attemptCount: (metadata.attemptCount || 0) + 1,
          errorMessage: undefined, // Clear previous error
        };
        await recording.save();

        // ✅ PHASE 2: Re-queue processing job (simplified signature)
        const { addRecordingProcessingJob } = await import('../../queues/recordingProcessingQueue');
        await addRecordingProcessingJob(
          String(recording._id),
          String(recording.projectId)
        );

        console.log('✅ Processing job re-queued successfully');
        console.log(`   Attempt: ${recording.processingMetadata.attemptCount}`);
        console.log(`   Chunks: ${metadata.chunkIds.length}`);

        return {
          success: true,
          message: `Processing retry initiated (Attempt ${recording.processingMetadata.attemptCount}).`,
          recording,
        };
      } catch (error: any) {
        console.error('❌ Failed to retry:', error);
        throw new GraphQLError(error.message || 'Failed to retry processing', {
          extensions: {
            code: 'INTERNAL_SERVER_ERROR',
            originalError: error,
          },
        });
      }
    },

    // ✅ PHASE 2: Updated createStudioRecording - queries Chunk collection instead of accepting chunkIds
    createStudioRecording: async (
      _: any,
      { input }: { input: CreateStudioRecordingInput },
      context: GraphQLContext
    ) => {
      try {
        console.log('\n╔═══════════════════════════════════════════════════════════╗');
        console.log('║   🎬 CREATE STUDIO RECORDING (PHASE 2 - GraphQL)         ║');
        console.log('╚═══════════════════════════════════════════════════════════╝');

        if (!context.user) {
          throw new GraphQLError('Authentication required', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        console.log('📋 Recording details:', {
          sessionId: input.sessionId,
          projectId: input.projectId,
          name: input.name,
          duration: `${Math.floor(input.duration / 1000)}s`,
          participantId: input.participantId,
        });

        // Verify project exists and belongs to user
        const project = await Project.findOne({
          _id: input.projectId,
          userId: context.user.userId,
        });

        if (!project) {
          throw new GraphQLError('Project not found or unauthorized', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        console.log('✅ Project found:', project.name);

        // Verify session exists (optional - can be null for direct recordings)
        if (input.sessionId) {
          const session = await Session.findById(input.sessionId);
          if (!session) {
            console.warn('⚠️  Session not found, continuing anyway');
          } else {
            console.log('✅ Session found:', session.name);
          }
        }

        // ✅ PHASE 2: Query Chunk collection to validate chunks exist
        const { Chunk } = await import('../../models/Chunk');

        // Calculate time range for this recording
        // Add 5-minute buffer before start to catch any clock skew
        const recordingStartTime = new Date(Date.now() - input.duration - 5 * 60 * 1000);
        const recordingEndTime = new Date();

        console.log(`📋 Looking for chunks created between ${recordingStartTime.toISOString()} and ${recordingEndTime.toISOString()}`);

        // Query function
        const queryChunks = async () => {
          return await Chunk.find({
            participantId: input.participantId,
            sessionId: input.sessionId, // CRITICAL: Only from THIS session
            recordingId: null, // Only find chunks not yet linked to a recording
            uploadStatus: 'completed',
            createdAt: {
              $gte: recordingStartTime, // Created after recording start (with buffer)
              $lte: recordingEndTime,    // Created before now
            },
          }).sort({ chunkIndex: 1 });
        };

        // First attempt
        let chunks = await queryChunks();

        // ✅ RACE CONDITION FIX: If no chunks found, wait for chunk documents to be created
        if (chunks.length === 0) {
          console.log('⏳ No chunks found on first attempt. Waiting 3s for chunk documents to be created...');

          // Wait 3 seconds for async chunk creation to complete
          await new Promise(resolve => setTimeout(resolve, 3000));

          // Retry query
          chunks = await queryChunks();

          if (chunks.length === 0) {
            console.log('❌ Still no chunks found after retry');
            throw new GraphQLError('No chunks found for this recording. Please ensure chunks are uploaded before creating the recording.', {
              extensions: { code: 'BAD_USER_INPUT' },
            });
          }

          console.log(`✅ Found ${chunks.length} chunks after waiting`);
        } else {
          console.log(`✅ Found ${chunks.length} chunks in Chunk collection (created recently)`);
        }

        // Create Recording document (simplified - no processingMetadata)
        console.log('💾 Creating recording in MongoDB...');
        const recording = new Recording({
          projectId: project._id,
          sessionId: input.sessionId || null,
          name: input.name,
          duration: Math.floor(input.duration / 1000), // Convert ms to seconds
          status: 'processing', // Will be 'ready' after processing
          transcriptStatus: 'pending',
          tracks: [], // Deprecated - kept for backward compatibility
          trackIds: [], // Will be populated by processing job
          participants: [], // Will be populated by processing job
          recordingStartedAt: new Date(Date.now() - input.duration), // Approximate
          recordingEndedAt: new Date(),
        });

        await recording.save();
        console.log('✅ Recording created:', recording._id);

        // ✅ Link ONLY recent chunks from THIS session to recording
        const linkResult = await Chunk.updateMany(
          {
            participantId: input.participantId,
            sessionId: input.sessionId, // CRITICAL: Only from THIS session
            recordingId: null,
            createdAt: {
              $gte: recordingStartTime,
              $lte: recordingEndTime,
            },
          },
          { recordingId: recording._id }
        );
        console.log(`✅ Linked ${linkResult.modifiedCount} chunks to recording (prevented ${chunks.length - linkResult.modifiedCount} old chunks from being linked)`);

        // Add recording to project's recordings array
        project.recordings.push(recording._id as any);
        await project.save();
        console.log('✅ Recording linked to project');

        // ✅ PHASE 2: Queue processing job (simplified - only recordingId and projectId)
        console.log('📋 Queuing processing job...');
        const { addRecordingProcessingJob } = await import('../../queues/recordingProcessingQueue');
        await addRecordingProcessingJob(
          String(recording._id),
          input.projectId
        );

        console.log('✅ Processing job queued successfully');

        console.log('\n╔═══════════════════════════════════════════════════════════╗');
        console.log('║   ✅ STUDIO RECORDING CREATED                            ║');
        console.log('╚═══════════════════════════════════════════════════════════╝\n');

        return {
          success: true,
          message: 'Recording created successfully. Processing will begin shortly.',
          recording,
        };
      } catch (error: any) {
        console.error('\n╔═══════════════════════════════════════════════════════════╗');
        console.error('║   ❌ FAILED TO CREATE STUDIO RECORDING                   ║');
        console.error('╚═══════════════════════════════════════════════════════════╝');
        console.error('Error details:', error);

        throw new GraphQLError(error.message || 'Failed to create recording', {
          extensions: {
            code: 'INTERNAL_SERVER_ERROR',
            originalError: error,
          },
        });
      }
    },

    // ✅ PHASE 3: Queue-based finalization (Production approach)
    finalizeRecording: async (
      _: any,
      { input }: { input: any },
      context: GraphQLContext
    ) => {
      try {
        if (!context.user) {
          throw new GraphQLError('Authentication required', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        console.log('\n╔═══════════════════════════════════════════════════════════╗');
        console.log('║   🎬 QUEUE RECORDING FINALIZATION                        ║');
        console.log('╚═══════════════════════════════════════════════════════════╝');
        console.log(`Temp Recording ID: ${input.tempRecordingId}`);
        console.log(`Session ID: ${input.sessionId}`);
        console.log(`Duration: ${input.duration}ms`);
        console.log(`Expected Chunks: ${input.expectedChunkCount || 'unknown'}`);

        // Verify project access
        const { Project } = await import('../../models/Project');
        const project = await Project.findOne({
          _id: input.projectId,
          userId: context.user.userId,
        });

        if (!project) {
          throw new GraphQLError('Project not found or access denied', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        // Add to finalization queue
        const { addFinalizeRecordingJob } = await import('../../queues/finalizeRecordingQueue');
        await addFinalizeRecordingJob({
          tempRecordingId: input.tempRecordingId,
          sessionId: input.sessionId,
          projectId: input.projectId,
          participantId: input.participantId,
          duration: input.duration,
          name: input.name,
          expectedChunkCount: input.expectedChunkCount,
        });

        console.log('✅ Recording finalization queued successfully\n');

        return {
          success: true,
          message: 'Recording finalization queued. You will be notified when processing completes.',
          tempRecordingId: input.tempRecordingId,
        };
      } catch (error: any) {
        console.error('❌ Failed to queue recording finalization:', error);

        throw new GraphQLError(error.message || 'Failed to queue recording finalization', {
          extensions: {
            code: 'INTERNAL_SERVER_ERROR',
            originalError: error,
          },
        });
      }
    },

    uploadFile: async (
      _: any,
      { input }: { input: UploadFileInput },
      context: GraphQLContext
    ) => {
      try {
        if (!context.user) {
          throw new GraphQLError('Authentication required', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        console.log('\n╔═══════════════════════════════════════════════════════════╗');
        console.log('║   📤 GRAPHQL FILE UPLOAD                                  ║');
        console.log('╚═══════════════════════════════════════════════════════════╝');

        const project = await Project.findOne({
          _id: input.projectId,
          userId: context.user.userId,
        });

        if (!project) {
          throw new GraphQLError('Project not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

      // Create tracks based on file type
      const tracks: any[] = [];
      const isVideo = input.fileType.startsWith('video');
      const isAudio = input.fileType.startsWith('audio');
      const recordingName = input.name || input.fileName;

      console.log('📋 Upload details:', {
        fileName: input.fileName,
        fileType: input.fileType,
        fileUrl: input.fileUrl,
        duration: input.duration,
        speakerCount: input.speakerCount,
        isVideo,
        isAudio,
        recordingName
      });

      // For video files: create video track (for player) + audio track (for editing, processing)
      // For audio files: create audio track(s) with status="ready" based on speakerCount
      if (isVideo) {
        const videoTrackId = uuidv4();
        const audioTrackId = uuidv4();
        const audioFileName = `${recordingName.replace(/\.[^/.]+$/, '')}.mp3`;

        // Create video track (ready immediately, for playback)
        tracks.push({
          id: videoTrackId,
          name: input.fileName,
          type: 'video',
          url: input.fileUrl,
          duration: input.duration || 0,
          status: 'ready',
          hidden: true, // Hide from tracks list UI
        });

        // Create audio track (processing, for editing)
        tracks.push({
          id: audioTrackId,
          name: audioFileName,
          type: 'audio',
          url: '', // Will be set by background job
          duration: 0, // Will be set by background job
          status: 'processing',
        });

        console.log('📋 Tracks created:', {
          video: { id: videoTrackId, name: input.fileName, hidden: true },
          audio: { id: audioTrackId, name: audioFileName, status: 'processing' }
        });
      } else if (isAudio) {
        // For audio files, create track(s) with "ready" status based on speakerCount
        for (let i = 0; i < input.speakerCount; i++) {
          const trackId = uuidv4();
          tracks.push({
            id: trackId,
            name: input.speakerName || `Speaker ${i + 1}`,
            type: 'audio',
            url: input.fileUrl,
            duration: input.duration,
            speakerName: input.speakerName || `Speaker ${i + 1}`,
            status: 'ready',
          });

          console.log('📝 Created audio track:', {
            trackId,
            name: input.speakerName || `Speaker ${i + 1}`,
            url: input.fileUrl
          });
        }
      } else {
        // For other files (images), create video track
        const trackId = uuidv4();
        tracks.push({
          id: trackId,
          name: input.fileName,
          type: 'video',
          url: input.fileUrl,
          duration: input.duration,
          status: 'ready',
        });

        console.log('📝 Created image/video track:', {
          trackId,
          name: input.fileName
        });
      }

      console.log('💾 Creating recording in database...');
      const recording = new Recording({
        projectId: input.projectId,
        name: input.fileName,
        duration: input.duration,
        videoUrl: isVideo ? input.fileUrl : undefined, // Store video file path
        tracks,
        status: 'ready',
      });

      console.log('   Recording object created, saving to DB...');
      await recording.save();

      console.log('✅ Recording saved to database:', {
        recordingId: recording._id,
        tracksCount: recording.tracks.length,
        tracks: recording.tracks.map((t: any) => ({
          id: t.id,
          type: t.type,
          name: t.name,
          status: t.status,
          hidden: t.hidden
        }))
      });

      // Add recording to project
      project.recordings.push(recording._id as any);
      await project.save();

      console.log('✅ Recording added to project:', {
        projectId: input.projectId,
        recordingId: recording._id
      });

      // If it's a video file, queue background job for audio extraction
      if (isVideo) {
        const videoTrack = tracks[0]; // Video track (for player)
        const audioTrack = tracks[1]; // Audio track (for editing)
        const videoFilePath = path.join(process.cwd(), input.fileUrl);

        await audioExtractionQueue.add({
          recordingId: String(recording._id),
          videoFilePath,
          recordingName,
          trackId: audioTrack.id,
        });

        console.log('🎬 Audio extraction job queued:', {
          recordingId: String(recording._id),
          videoTrackId: videoTrack.id,
          audioTrackId: audioTrack.id,
        });
      }

      // If it's an audio file, queue waveform generation for each track
      if (isAudio) {
        const { waveformQueue } = await import('../../queues/waveformQueue');
        const { getIO } = await import('../../services/socketService');
        const io = getIO();

        for (const track of tracks) {
          const audioFilePath = path.join(process.cwd(), input.fileUrl);

          const job = await waveformQueue.add({
            recordingId: String(recording._id),
            trackId: track.id,
            audioFilePath,
          });

          // Get queue position
          const waitingJobs = await waveformQueue.getWaiting();
          const queuePosition = waitingJobs.findIndex((j: any) => j.id === job.id) + 1;

          console.log('🎵 Waveform generation job queued (GraphQL):', {
            recordingId: String(recording._id),
            trackId: track.id,
            jobId: job.id,
            queuePosition: queuePosition > 0 ? queuePosition : 'processing',
          });

          // Emit initial queue position to frontend
          if (queuePosition > 0) {
            io.emit('queue-position-update', {
              recordingId: String(recording._id),
              trackId: track.id,
              position: queuePosition,
              queueType: 'waveform',
              status: `Waveform generation queued - Position #${queuePosition}`,
            });
          }
        }
      }

        console.log('\n╔═══════════════════════════════════════════════════════════╗');
        console.log('║   ✅ UPLOAD COMPLETE                                      ║');
        console.log('╚═══════════════════════════════════════════════════════════╝\n');

        return {
          success: true,
          message: 'File uploaded successfully',
          recording,
        };
      } catch (error: any) {
        console.error('\n╔═══════════════════════════════════════════════════════════╗');
        console.error('║   ❌ UPLOAD FAILED                                        ║');
        console.error('╚═══════════════════════════════════════════════════════════╝');
        console.error('Error details:', error);
        console.error('Stack trace:', error.stack);

        throw new GraphQLError(error.message || 'Failed to upload file', {
          extensions: {
            code: 'INTERNAL_SERVER_ERROR',
            originalError: error
          },
        });
      }
    },

    updateRecording: async (
      _: any,
      { id, input }: { id: string; input: UpdateRecordingInput },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const recording = await Recording.findById(id);

      if (!recording) {
        throw new GraphQLError('Recording not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      const project = await Project.findOne({
        _id: recording.projectId,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Unauthorized', {
          extensions: { code: 'FORBIDDEN' },
        });
      }

      // Update recording fields
      if (input.name !== undefined) recording.name = input.name;
      if (input.thumbnail !== undefined) recording.thumbnail = input.thumbnail;

      await recording.save();

      return {
        success: true,
        message: 'Recording updated successfully',
        recording,
      };
    },

    moveRecording: async (
      _: any,
      { recordingId, targetProjectId }: { recordingId: string; targetProjectId: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const recording = await Recording.findById(recordingId);

      if (!recording) {
        throw new GraphQLError('Recording not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      // Verify user owns the source project
      const sourceProject = await Project.findOne({
        _id: recording.projectId,
        userId: context.user.userId,
      });

      if (!sourceProject) {
        throw new GraphQLError('Unauthorized - Source project not found', {
          extensions: { code: 'FORBIDDEN' },
        });
      }

      // Verify user owns the target project
      const targetProject = await Project.findOne({
        _id: targetProjectId,
        userId: context.user.userId,
      });

      if (!targetProject) {
        throw new GraphQLError('Unauthorized - Target project not found', {
          extensions: { code: 'FORBIDDEN' },
        });
      }

      // Remove from source project
      sourceProject.recordings = sourceProject.recordings.filter(
        (recId: any) => String(recId) !== recordingId
      );
      await sourceProject.save();

      // Add to target project
      if (!targetProject.recordings.includes(recordingId as any)) {
        targetProject.recordings.push(recordingId as any);
      }
      await targetProject.save();

      // Update recording's projectId
      recording.projectId = targetProjectId as any;
      await recording.save();

      return {
        success: true,
        message: 'Recording moved successfully',
        recording,
      };
    },

    deleteRecording: async (
      _: any,
      { id }: { id: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      console.log('\n╔═══════════════════════════════════════════════════════════╗');
      console.log('║   🗑️  DELETE RECORDING                                    ║');
      console.log('╚═══════════════════════════════════════════════════════════╝');
      console.log(`📋 Recording ID: ${id}\n`);

      const recording = await Recording.findById(id);

      if (!recording) {
        throw new GraphQLError('Recording not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      const project = await Project.findOne({
        _id: recording.projectId,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Unauthorized', {
          extensions: { code: 'FORBIDDEN' },
        });
      }

      // 1. Cancel any queued/active extraction jobs
      const { QueueManagementService } = await import('../../services/queueManagementService');
      await QueueManagementService.cancelExtractionJobs(id);

      // 2. Cancel any queued/active transcription jobs
      await QueueManagementService.cancelTranscriptionJobs(id);

      // 3. Cancel any queued/active translation jobs
      await QueueManagementService.cancelTranslationJobs(id);

      // 4. Cancel any queued/active waveform generation jobs
      await QueueManagementService.cancelWaveformJobs(id);

      // 4.5. Invalidate waveform caches for all tracks
      console.log('🗑️  Invalidating waveform caches...');
      const { WaveformCache } = await import('../../services/waveformCache');

      // Invalidate cache for embedded tracks (uploads)
      for (const track of recording.tracks) {
        if (track.id) {
          await WaveformCache.invalidate(track.id);
        }
      }

      // Invalidate cache for Track collection (studio recordings)
      const { Track } = await import('../../models/Track');
      const studioTracks = await Track.find({ recordingId: id });
      for (const track of studioTracks) {
        await WaveformCache.invalidate(String(track._id));
      }

      console.log(`   ✅ Invalidated waveform caches for ${recording.tracks.length + studioTracks.length} tracks`);

      // 5. Delete associated data
      console.log('🗑️  Deleting associated data...');
      await Edit.deleteMany({ recordingId: id });
      await Export.deleteMany({ recordingId: id });
      console.log('   ✅ Deleted edits and exports');

      // 5. Delete associated transcript (including translations)
      if (recording.transcriptId) {
        try {
          await Transcript.findByIdAndDelete(recording.transcriptId);
          console.log(`   ✅ Deleted transcript and all translations: ${recording.transcriptId}`);
        } catch (error) {
          console.error('   ⚠️  Failed to delete transcript:', error);
        }
      }

      // 6. Delete audio/video files from tracks
      console.log('🗑️  Cleaning up track files...');
      const fs = await import('fs');
      const path = await import('path');

      for (const track of recording.tracks) {
        if (track.url) {
          try {
            const filePath = path.join(process.cwd(), track.url);
            if (fs.existsSync(filePath)) {
              fs.unlinkSync(filePath);
              console.log(`   ✅ Deleted file: ${track.url}`);
            }
          } catch (error) {
            console.error(`   ⚠️  Failed to delete file ${track.url}:`, error);
          }
        }
      }

      // 7. Remove from project
      project.recordings = project.recordings.filter(
        (recId: any) => String(recId) !== id
      );
      await project.save();

      // 8. Delete recording document
      await Recording.deleteOne({ _id: id });

      // 9. Broadcast updated queue positions
      await QueueManagementService.broadcastQueuePositions();

      console.log('╔═══════════════════════════════════════════════════════════╗');
      console.log('║   ✅ RECORDING DELETED SUCCESSFULLY                       ║');
      console.log('╚═══════════════════════════════════════════════════════════╝\n');

      return {
        success: true,
        message: 'Recording and all associated data deleted successfully',
        recording: null,
      };
    },

    generateTranscript: async (
      _: any,
      { recordingId }: { recordingId: string },
      context: GraphQLContext
    ) => {
      console.log('\n╔═══════════════════════════════════════════════════════════╗');
      console.log('║   🎤 GENERATE TRANSCRIPT MUTATION CALLED                 ║');
      console.log('╚═══════════════════════════════════════════════════════════╝');
      console.log(`📋 Recording ID: ${recordingId}`);
      console.log(`👤 User ID: ${context.user?.userId || 'NOT AUTHENTICATED'}\n`);

      if (!context.user) {
        console.error('❌ Authentication required - user not logged in');
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      console.log('🔍 Looking up recording in database...');
      const recording = await Recording.findById(recordingId);

      if (!recording) {
        console.error(`❌ Recording not found: ${recordingId}`);
        throw new GraphQLError('Recording not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      console.log(`✅ Recording found: "${recording.name}"`);
      console.log(`📁 Project ID: ${recording.projectId}`);

      console.log('🔐 Verifying user owns this recording...');
      const project = await Project.findOne({
        _id: recording.projectId,
        userId: context.user.userId,
      });

      if (!project) {
        console.error(`❌ Unauthorized - user ${context.user.userId} does not own project ${recording.projectId}`);
        throw new GraphQLError('Unauthorized', {
          extensions: { code: 'FORBIDDEN' },
        });
      }

      console.log('✅ User authorized');

      // Check if transcription already exists or is processing
      console.log(`📊 Current transcript status: ${recording.transcriptStatus || 'not set'}`);
      if (recording.transcriptStatus === 'processing') {
        console.warn('⚠️  Transcription already in progress - rejecting duplicate request');
        throw new GraphQLError('Transcription already in progress', {
          extensions: { code: 'CONFLICT' },
        });
      }

      // Find the audio track (either from video extraction or direct audio upload)
      console.log(`🔍 Looking for audio track in ${recording.tracks.length} tracks...`);
      const audioTrack = recording.tracks.find(
        (track: any) => track.type === 'audio' && track.status === 'ready'
      );

      if (!audioTrack) {
        console.error('❌ No ready audio track found');
        console.log('Available tracks:', recording.tracks.map((t: any) => `${t.type} (${t.status})`).join(', '));
        throw new GraphQLError('No audio track available for transcription', {
          extensions: { code: 'BAD_REQUEST' },
        });
      }

      console.log(`✅ Audio track found: ${audioTrack.name}`);
      console.log(`📂 Audio URL: ${audioTrack.url}`);

      // Get absolute path to audio file
      const audioFilePath = path.resolve(process.cwd(), audioTrack.url);
      console.log(`📂 Absolute path: ${audioFilePath}`);

      // Update status to queued (will change to processing when job starts)
      console.log('📝 Updating recording status to "queued"...');
      recording.transcriptStatus = 'queued';
      await recording.save();
      console.log('✅ Status updated to queued');

      // Queue transcription job
      console.log('\n🚀 ========================================');
      console.log('   QUEUING TRANSCRIPTION JOB');
      console.log('========================================');
      console.log(`📋 Recording ID: ${recordingId}`);
      console.log(`🎵 Audio File: ${audioFilePath}`);
      console.log('========================================\n');

      await addTranscriptionJob(recordingId, audioFilePath);

      console.log('✅ Transcription job successfully queued!');
      console.log('📊 Job will be processed by Bull queue worker');
      console.log('🔔 Watch for progress logs starting with "📊 Progress:"\n');

      return {
        success: true,
        message: 'Transcription started',
        recording,
      };
    },

    translateTranscript: async (
      _: any,
      { text, targetLanguage }: { text: string; targetLanguage: string }
    ) => {
      console.log('\n╔═══════════════════════════════════════════════════════════╗');
      console.log('║   🌐 TRANSLATE TRANSCRIPT MUTATION CALLED                ║');
      console.log('╚═══════════════════════════════════════════════════════════╝');
      console.log(`📝 Text length: ${text.length} characters`);
      console.log(`🎯 Target language: ${targetLanguage}\n`);

      const translatedText = await TranslationService.translateText(text, targetLanguage);

      console.log('✅ Translation completed successfully\n');

      return {
        translatedText,
      };
    },

    translateAudioTrack: async (
      _: any,
      { input }: { input: TranslateAudioInput },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      try {
        const { recordingId, targetLanguage, voiceId } = input;

        // 1. Find the recording
        const recording = await Recording.findById(recordingId);
        if (!recording) {
          throw new Error('Recording not found');
        }

        // 2. Generate track ID
        const trackId = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

        // 3. Language names for track naming
        const languageNames: { [key: string]: string } = {
          'en': 'English',
          'es': 'Spanish',
          'fr': 'French',
          'de': 'German',
          'it': 'Italian',
          'pt': 'Portuguese',
          'ru': 'Russian',
          'ja': 'Japanese',
          'ko': 'Korean',
          'zh': 'Chinese',
          'ar': 'Arabic',
          'hi': 'Hindi',
        };

        const languageName = languageNames[targetLanguage] || targetLanguage.toUpperCase();
        const trackName = `${recording.name} (${languageName})`;

        // 4. Check if a track with the same targetLanguage already exists (for retry)
        let existingTrack = recording.tracks.find((track: any) =>
          track.targetLanguage === targetLanguage &&
          track.voiceId === voiceId &&
          track.type === 'audio'
        );

        let actualTrackId: string;

        if (existingTrack) {
          // Track exists - update it to 'processing' status (retry)
          console.log(`🔄 Found existing track for retry: ${existingTrack.id}`);
          existingTrack.status = 'processing';
          existingTrack.url = ''; // Clear old URL
          actualTrackId = existingTrack.id;

          console.log(`✅ Track updated to 'processing' status for retry:`, {
            trackId: actualTrackId,
            name: trackName,
          });
        } else {
          // No existing track - create a new one
          console.log(`➕ Creating new translation track`);
          recording.tracks.push({
            id: trackId,
            name: trackName,
            type: 'audio',
            url: '', // Will be filled in by queue processor
            duration: 0, // Will be filled in by queue processor
            status: 'processing',
            hidden: false,
            targetLanguage, // Store target language for retry functionality
            voiceId, // Store voice ID for retry functionality
          });
          actualTrackId = trackId;

          console.log(`✅ Track added with 'processing' status:`, {
            trackId: actualTrackId,
            name: trackName,
          });
        }

        await recording.save();

        // 5. Queue the translation job
        await audioTranslationQueue.add({
          recordingId,
          targetLanguage,
          voiceId,
          trackId,
        });

        console.log(`🔄 Translation job queued for recording ${recordingId}`);

        // Broadcast queue positions to all waiting jobs
        const { QueueManagementService } = await import('../../services/queueManagementService');
        await QueueManagementService.broadcastQueuePositions();

        // 6. Return immediately with the track info
        return {
          success: true,
          message: `Translation started! Track will be ready shortly.`,
          recording,
          audioTrackId: trackId,
        };
      } catch (error: any) {
        console.error('❌ Audio translation error:', error.message);

        return {
          success: false,
          message: error.message || 'Failed to start audio translation',
          recording: null,
          audioTrackId: null,
        };
      }
    },

    createEdit: async (
      _: any,
      { input }: { input: CreateEditInput },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const project = await Project.findOne({
        _id: input.projectId,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Unauthorized', {
          extensions: { code: 'FORBIDDEN' },
        });
      }

      const edit = new Edit({
        projectId: input.projectId,
        recordingId: input.recordingId,
        name: input.name,
        timeline: input.timeline,
        duration: input.duration,
      });

      await edit.save();

      project.edits.push(edit._id as any);
      await project.save();

      return {
        success: true,
        message: 'Edit created successfully',
        edit,
      };
    },

    updateEdit: async (
      _: any,
      { id, input }: { id: string; input: UpdateEditInput },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const edit = await Edit.findById(id);

      if (!edit) {
        throw new GraphQLError('Edit not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      const project = await Project.findOne({
        _id: edit.projectId,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Unauthorized', {
          extensions: { code: 'FORBIDDEN' },
        });
      }

      if (input.name !== undefined) edit.name = input.name;
      if (input.timeline !== undefined) edit.timeline = input.timeline;
      if (input.duration !== undefined) edit.duration = input.duration;
      if (input.thumbnail !== undefined) edit.thumbnail = input.thumbnail;

      await edit.save();

      return {
        success: true,
        message: 'Edit updated successfully',
        edit,
      };
    },

    deleteEdit: async (
      _: any,
      { id }: { id: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const edit = await Edit.findById(id);

      if (!edit) {
        throw new GraphQLError('Edit not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      const project = await Project.findOne({
        _id: edit.projectId,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Unauthorized', {
          extensions: { code: 'FORBIDDEN' },
        });
      }

      await Export.deleteMany({ editId: id });

      project.edits = project.edits.filter((editId: any) => String(editId) !== id);
      await project.save();
      await Edit.deleteOne({ _id: id });

      return {
        success: true,
        message: 'Edit deleted successfully',
        edit: null,
      };
    },

    createExport: async (
      _: any,
      { input }: { input: CreateExportInput },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const project = await Project.findOne({
        _id: input.projectId,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Unauthorized', {
          extensions: { code: 'FORBIDDEN' },
        });
      }

      const exportJob = new Export({
        projectId: input.projectId,
        recordingId: input.recordingId,
        editId: input.editId,
        name: input.name,
        format: input.format,
        resolution: input.resolution,
        status: 'pending',
      });

      await exportJob.save();

      project.exports.push(exportJob._id as any);
      await project.save();

      return {
        success: true,
        message: 'Export created successfully',
        export: exportJob,
      };
    },

    deleteExport: async (
      _: any,
      { id }: { id: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const exportJob = await Export.findById(id);

      if (!exportJob) {
        throw new GraphQLError('Export not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      const project = await Project.findOne({
        _id: exportJob.projectId,
        userId: context.user.userId,
      });

      if (!project) {
        throw new GraphQLError('Unauthorized', {
          extensions: { code: 'FORBIDDEN' },
        });
      }

      project.exports = project.exports.filter((expId: any) => String(expId) !== id);
      await project.save();
      await Export.deleteOne({ _id: id });

      return {
        success: true,
        message: 'Export deleted successfully',
        export: null,
      };
    },
  },

  Project: {
    id: (parent: any) => String(parent._id),
    userId: (parent: any) => String(parent.userId),
    sessionId: (parent: any) => parent.sessionId ? String(parent.sessionId._id || parent.sessionId) : null,
    session: (parent: any) => parent.sessionId || null,
    recordingCount: async (parent: any) => {
      return await Recording.countDocuments({ projectId: parent._id });
    },
    editCount: async (parent: any) => {
      return await Edit.countDocuments({ projectId: parent._id });
    },
    exportCount: async (parent: any) => {
      return await Export.countDocuments({ projectId: parent._id });
    },
    createdAt: (parent: any) => parent.createdAt?.toISOString() || new Date().toISOString(),
    updatedAt: (parent: any) => parent.updatedAt?.toISOString() || new Date().toISOString(),
    lastViewedAt: (parent: any) => parent.lastViewedAt ? parent.lastViewedAt.toISOString() : null,
  },

  Recording: {
    id: (parent: any) => String(parent._id),
    projectId: (parent: any) => String(parent.projectId),
    transcriptId: (parent: any) => parent.transcriptId ? String(parent.transcriptId) : null,
    // Fetch tracks from Track collection
    tracks: async (parent: any) => {
      try {
        // If trackIds exists, fetch from Track collection (Phase 2)
        if (parent.trackIds && parent.trackIds.length > 0) {
          const tracks = await Track.find({ recordingId: parent._id, status: { $ne: 'error' } })
            .sort({ displayOrder: 1, createdAt: 1 })
            .lean();

          // Map Track documents to GraphQL Track type
          return tracks.map((track: any) => ({
            id: String(track._id),
            name: track.sourceName || track.sourceType,
            type: track.type, // 'audio' or 'video'
            url: track.url, // Backend proxy URL: /api/stream/track/:id
            duration: track.duration,
            speakerName: track.sourceName,
            waveformData: track.waveformData || [], // ✅ Include waveform data
            status: track.status,
            hidden: track.hidden || false,
            targetLanguage: track.targetLanguage || null,
            voiceId: track.voiceId || null,
          }));
        }

        // Backward compatibility: return embedded tracks if they exist (Phase 1)
        if (parent.tracks && Array.isArray(parent.tracks)) {
          return parent.tracks;
        }

        return [];
      } catch (error) {
        console.error('Error fetching tracks:', error);
        return [];
      }
    },
    // Optionally populate transcript from separate collection
    transcript: async (parent: any) => {
      // Return embedded transcript if it exists (backward compatibility)
      if (parent.transcript) {
        return parent.transcript;
      }
      // Otherwise fetch from Transcript collection
      if (parent.transcriptId) {
        try {
          const transcript = await Transcript.findById(parent.transcriptId);
          return transcript || null;
        } catch (error) {
          console.error('Error fetching transcript:', error);
          return null;
        }
      }
      return null;
    },
    createdAt: (parent: any) => parent.createdAt?.toISOString() || new Date().toISOString(),
    updatedAt: (parent: any) => parent.updatedAt?.toISOString() || new Date().toISOString(),
  },

  Edit: {
    id: (parent: any) => String(parent._id),
    projectId: (parent: any) => String(parent.projectId),
    recordingId: (parent: any) => String(parent.recordingId),
    createdAt: (parent: any) => parent.createdAt?.toISOString() || new Date().toISOString(),
    updatedAt: (parent: any) => parent.updatedAt?.toISOString() || new Date().toISOString(),
  },

  Export: {
    id: (parent: any) => String(parent._id),
    projectId: (parent: any) => String(parent.projectId),
    recordingId: (parent: any) => String(parent.recordingId),
    editId: (parent: any) => parent.editId ? String(parent.editId) : null,
    createdAt: (parent: any) => parent.createdAt?.toISOString() || new Date().toISOString(),
    updatedAt: (parent: any) => parent.updatedAt?.toISOString() || new Date().toISOString(),
  },
};

export default projectResolvers;
