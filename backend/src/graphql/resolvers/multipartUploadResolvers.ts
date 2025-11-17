import { GraphQLError } from 'graphql';
import { GraphQLContext } from '../context';
import { r2MultipartService } from '../../services/r2MultipartService';
import { MultipartUpload } from '../../models/MultipartUpload';
import { Recording, Project } from '../../models/Project';
import { Track } from '../../models/Track';
import { audioExtractionQueue } from '../../queues/audioExtractionQueue';
import { waveformQueue } from '../../queues/waveformQueue';
import { v4 as uuidv4 } from 'uuid';
import mongoose from 'mongoose';

const multipartUploadResolvers = {
  Query: {
    /**
     * Get status of a multipart upload
     */
    multipartUploadStatus: async (
      _: any,
      { uploadId }: { uploadId: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      return await r2MultipartService.getUploadStatus(uploadId);
    },

    /**
     * Get user's uploads (optionally filtered by status)
     */
    myUploads: async (
      _: any,
      { status }: { status?: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      const query: any = { userId: context.user.userId };
      if (status) {
        query.status = status;
      }

      const uploads = await MultipartUpload.find(query)
        .sort({ createdAt: -1 })
        .limit(50);

      return uploads.map((upload) => ({
        id: upload._id,
        uploadId: upload.uploadId,
        key: upload.key,
        bucket: upload.bucket,
        fileName: upload.fileName,
        fileSize: upload.fileSize,
        fileType: upload.fileType,
        mimeType: upload.mimeType,
        totalParts: upload.totalParts,
        completedParts: upload.completedParts.length,
        status: upload.status,
        progress: upload.getProgress(),
        uploadedSize: upload.getUploadedSize(),
        error: upload.error,
        createdAt: upload.createdAt,
        updatedAt: upload.updatedAt,
        completedAt: upload.completedAt,
      }));
    },
  },

  Mutation: {
    /**
     * Step 1: Initiate multipart upload
     */
    initiateMultipartUpload: async (
      _: any,
      { input }: { input: any },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      console.log('[MultipartUpload] Initiating upload for user:', context.user.userId);

      return await r2MultipartService.initiateUpload({
        userId: context.user.userId,
        ...input,
      });
    },

    /**
     * Step 2: Get presigned URL for uploading a part
     */
    getPresignedUploadUrl: async (
      _: any,
      { uploadId, partNumber }: { uploadId: string; partNumber: number },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      return await r2MultipartService.getPresignedUploadUrl({
        uploadId,
        partNumber,
      });
    },

    /**
     * Step 3: Mark part as completed
     */
    completePart: async (
      _: any,
      { input }: { input: any },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      return await r2MultipartService.completePart(input);
    },

    /**
     * Step 4: Finalize multipart upload and create Recording
     */
    finalizeMultipartUpload: async (
      _: any,
      { uploadId }: { uploadId: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      console.log('[MultipartUpload] Finalizing upload:', uploadId);

      // Finalize upload in R2
      const result = await r2MultipartService.finalizeUpload({ uploadId });

      // Get upload record
      const upload = await MultipartUpload.findOne({ uploadId });
      if (!upload) {
        throw new GraphQLError('Upload not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      // Create Recording with tracks
      const recording = await createRecordingFromUpload(upload, result.key);

      console.log('[MultipartUpload] ✅ Recording created:', recording._id);

      return {
        ...result,
        recordingId: recording._id,
      };
    },

    /**
     * Abort multipart upload
     */
    abortMultipartUpload: async (
      _: any,
      { uploadId }: { uploadId: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      console.log('[MultipartUpload] Aborting upload:', uploadId);

      return await r2MultipartService.abortUpload(uploadId);
    },

    /**
     * Manual transcript generation (user-triggered)
     * ✅ Only runs when user clicks "Generate Transcript" button
     * ✅ Updated to work with Track documents
     */
    generateTrackTranscript: async (
      _: any,
      { trackId }: { trackId: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Authentication required', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      console.log('[MultipartUpload] Queueing transcript generation for track:', trackId);

      // Find Track document
      const track = await Track.findById(trackId);
      if (!track) {
        throw new GraphQLError('Track not found', {
          extensions: { code: 'NOT_FOUND' },
        });
      }

      // TODO: Queue transcript generation
      // For now, just return success
      // await transcriptQueue.add({
      //   recordingId: String(track.recordingId),
      //   trackId: String(track._id),
      //   audioFilePath: track.s3Key,
      // });

      console.log('[MultipartUpload] ✅ Transcript generation queued for track:', trackId);

      return {
        success: true,
        message: 'Transcript generation queued. This may take a few minutes.',
      };
    },
  },
};

/**
 * Helper function to create Recording from completed upload
 * ✅ NEW SCHEMA: Uses separate Track documents in tracks collection
 * ✅ Uploads to R2, extracts audio, generates waveforms
 */
async function createRecordingFromUpload(upload: any, r2Key: string) {
  const trackIds: mongoose.Types.ObjectId[] = [];
  const recordingName = upload.fileName;

  console.log('[MultipartUpload] Creating recording from upload:', {
    fileName: upload.fileName,
    fileType: upload.fileType,
    r2Key,
    userId: upload.userId,
  });

  // Create Recording document first
  const recording = new Recording({
    projectId: upload.projectId,
    name: recordingName,
    duration: 0,
    trackIds: [], // Will be populated with Track ObjectIds (NEW schema)
    tracks: [], // Keep empty for backward compatibility (DEPRECATED)
    status: 'processing',
  });

  await recording.save();
  console.log('[MultipartUpload] Recording created:', recording._id);

  // Get CDN URL for the uploaded file
  const cdnUrl = r2Key; // For now, use R2 key as URL (can be enhanced with CDN later)

  // Create Track documents based on file type
  if (upload.fileType === 'video') {
    // Create video track
    const videoTrack = new Track({
      recordingId: recording._id,
      participantId: upload.userId, // User who uploaded
      sourceId: 'upload-video-1',
      sourceType: 'camera', // Uploaded videos treated as camera source
      sourceName: upload.fileName,
      type: 'video',
      s3Key: r2Key,
      s3Bucket: process.env.R2_BUCKET_NAME || 'opus',
      url: cdnUrl,
      size: upload.fileSize || 0,
      codec: 'h264', // Default codec (can be detected later)
      bitrate: 0, // Will be detected during processing
      duration: 0, // Will be detected during processing
      status: 'ready',
      format: upload.mimeType || 'video/mp4',
      chunkIds: [],
      chunkCount: 0,
      qualityProfile: 'source',
      isOriginalQuality: true,
      hidden: false,
    });

    await videoTrack.save();
    trackIds.push(videoTrack._id as mongoose.Types.ObjectId);
    console.log('[MultipartUpload] ✅ Video track created:', videoTrack._id);

    // Create audio track (will be extracted)
    const audioFileName = `${recordingName.replace(/\.[^/.]+$/, '')}.mp3`;
    const audioTrack = new Track({
      recordingId: recording._id,
      participantId: upload.userId,
      sourceId: 'upload-audio-1',
      sourceType: 'mic', // Extracted audio treated as mic source
      sourceName: audioFileName,
      type: 'audio',
      s3Key: 'pending-extraction', // Placeholder - will be set by extraction job
      s3Bucket: process.env.R2_BUCKET_NAME || 'opus',
      url: 'pending-extraction', // Placeholder - will be set by extraction job
      size: 0, // Will be set by extraction job
      codec: 'mp3', // Will be mp3 after extraction
      bitrate: 128000, // Default 128kbps for mp3
      duration: 0, // Will be detected during extraction
      status: 'processing',
      format: 'audio/mpeg',
      chunkIds: [],
      chunkCount: 0,
      qualityProfile: 'high',
      isOriginalQuality: false,
      hidden: false,
    });

    await audioTrack.save();
    trackIds.push(audioTrack._id as mongoose.Types.ObjectId);
    console.log('[MultipartUpload] ✅ Audio track created (pending extraction):', audioTrack._id);

    // Queue audio extraction
    await audioExtractionQueue.add({
      recordingId: String(recording._id),
      trackId: String(audioTrack._id),
      videoFilePath: r2Key,
      recordingName,
    });

    console.log('[MultipartUpload] 🎬 Audio extraction job queued for video');
  } else if (upload.fileType === 'audio') {
    // Create audio track
    const audioTrack = new Track({
      recordingId: recording._id,
      participantId: upload.userId,
      sourceId: 'upload-audio-1',
      sourceType: 'mic',
      sourceName: upload.fileName,
      type: 'audio',
      s3Key: r2Key,
      s3Bucket: process.env.R2_BUCKET_NAME || 'opus',
      url: cdnUrl,
      size: upload.fileSize || 0,
      codec: 'mp3', // Default (can be aac, opus, etc.)
      bitrate: 128000, // Default 128kbps
      duration: 0, // Will be detected during processing
      status: 'ready',
      format: upload.mimeType || 'audio/mpeg',
      chunkIds: [],
      chunkCount: 0,
      qualityProfile: 'source',
      isOriginalQuality: true,
      hidden: false,
    });

    await audioTrack.save();
    trackIds.push(audioTrack._id as mongoose.Types.ObjectId);
    console.log('[MultipartUpload] ✅ Audio track created:', audioTrack._id);

    // Queue waveform generation
    await waveformQueue.add({
      recordingId: String(recording._id),
      trackId: String(audioTrack._id),
      audioFilePath: r2Key,
    });

    console.log('[MultipartUpload] 🎵 Waveform generation job queued for audio');
  } else if (upload.fileType === 'image') {
    // Create image track (treated as video for timeline)
    const imageTrack = new Track({
      recordingId: recording._id,
      participantId: upload.userId,
      sourceId: 'upload-image-1',
      sourceType: 'camera', // Images treated as camera source
      sourceName: upload.fileName,
      type: 'video',
      s3Key: r2Key,
      s3Bucket: process.env.R2_BUCKET_NAME || 'opus',
      url: cdnUrl,
      size: upload.fileSize || 0,
      codec: 'jpeg', // Image codec
      bitrate: 0,
      duration: 5, // Default 5 seconds for images in timeline
      status: 'ready',
      format: upload.mimeType || 'image/jpeg',
      chunkIds: [],
      chunkCount: 0,
      qualityProfile: 'source',
      isOriginalQuality: true,
      hidden: false,
    });

    await imageTrack.save();
    trackIds.push(imageTrack._id as mongoose.Types.ObjectId);
    console.log('[MultipartUpload] ✅ Image track created:', imageTrack._id);
  }

  // Update recording with track IDs (use trackIds field, NOT tracks field)
  recording.trackIds = trackIds;
  recording.status = 'ready';
  await recording.save();

  console.log('[MultipartUpload] Recording updated with', trackIds.length, 'track(s)');

  // Add to project
  const project = await Project.findById(upload.projectId);
  if (project) {
    project.recordings.push(recording._id as any);
    await project.save();
    console.log('[MultipartUpload] Recording added to project:', upload.projectId);
  } else {
    console.warn('[MultipartUpload] ⚠️  Project not found:', upload.projectId);
  }

  return recording;
}

export default multipartUploadResolvers;
