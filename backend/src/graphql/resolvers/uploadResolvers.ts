import { GraphQLError } from 'graphql';
import { GraphQLUpload } from 'graphql-upload-ts';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import { GraphQLContext } from '../context';
import { r2DirectUploadService } from '../../services/r2DirectUploadService';

interface UploadFile {
  filename: string;
  mimetype: string;
  encoding: string;
  createReadStream: () => NodeJS.ReadableStream;
}

// File size threshold for multipart upload (10MB)
const MULTIPART_THRESHOLD = 10 * 1024 * 1024;

// File type validation
const ALLOWED_FILE_TYPES = {
  image: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'],
  audio: ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'],
  video: ['.mp4', '.mov', '.avi', '.webm', '.mkv', '.m4v'],
};

// File size limits (in bytes)
const FILE_SIZE_LIMITS = {
  image: 10 * 1024 * 1024, // 10MB
  audio: 100 * 1024 * 1024, // 100MB
  video: 500 * 1024 * 1024, // 500MB
};

/**
 * Get file type from extension or mimetype
 */
function getFileType(filename: string, mimetype: string): 'image' | 'audio' | 'video' | null {
  const ext = path.extname(filename).toLowerCase();

  if (ALLOWED_FILE_TYPES.image.includes(ext) || mimetype.startsWith('image/')) return 'image';
  if (ALLOWED_FILE_TYPES.audio.includes(ext) || mimetype.startsWith('audio/')) return 'audio';
  if (ALLOWED_FILE_TYPES.video.includes(ext) || mimetype.startsWith('video/')) return 'video';

  return null;
}


/**
 * Upload a single file to R2
 */
async function uploadSingleFile(
  file: Promise<UploadFile>,
  context: GraphQLContext,
  requiredType?: 'image' | 'audio' | 'video',
  projectId?: string,
  name?: string
) {
  if (!context.user) {
    throw new GraphQLError('Not authenticated', {
      extensions: { code: 'UNAUTHENTICATED' },
    });
  }

  try {
    const { createReadStream, filename, mimetype } = await file;

    // Determine file type
    const fileType = getFileType(filename, mimetype);
    if (!fileType) {
      throw new GraphQLError('Invalid file type. Only images, audio, and video files are allowed.', {
        extensions: { code: 'BAD_USER_INPUT' },
      });
    }

    // Validate required type if specified
    if (requiredType && fileType !== requiredType) {
      throw new GraphQLError(`File must be ${requiredType}`, {
        extensions: { code: 'BAD_USER_INPUT' },
      });
    }

    // Calculate file size by streaming through
    let fileSize = 0;
    const stream = createReadStream();
    const chunks: Buffer[] = [];

    await new Promise<void>((resolve, reject) => {
      stream.on('data', (chunk: Buffer) => {
        fileSize += chunk.length;
        chunks.push(chunk);

        // Check file size limit
        if (fileSize > FILE_SIZE_LIMITS[fileType]) {
          if (typeof (stream as any).destroy === 'function') {
            (stream as any).destroy();
          }
          reject(new Error(`File size exceeds ${FILE_SIZE_LIMITS[fileType] / (1024 * 1024)}MB limit for ${fileType} files`));
        }
      });

      stream.on('end', () => resolve());
      stream.on('error', reject);
    });

    console.log(`📤 [R2 Upload] File size: ${(fileSize / 1024 / 1024).toFixed(2)}MB`);

    // Check if file should use multipart upload
    if (fileSize > MULTIPART_THRESHOLD) {
      throw new GraphQLError(
        `File size (${(fileSize / 1024 / 1024).toFixed(2)}MB) exceeds 10MB. Please use multipart upload for large files.`,
        {
          extensions: {
            code: 'FILE_TOO_LARGE',
            useMultipartUpload: true,
            fileSize,
          },
        }
      );
    }

    // Create readable stream from chunks
    const { Readable } = await import('stream');
    const uploadStream = Readable.from(chunks);

    // Upload to R2
    const uploadResult = await r2DirectUploadService.uploadFile({
      fileName: filename,
      fileType,
      mimeType: mimetype,
      stream: uploadStream,
      fileSize,
    });

    const uniqueId = uuidv4();
    const result = {
      id: uniqueId,
      filename: uploadResult.key.split('/').pop() || filename,
      originalName: name || filename,
      url: uploadResult.url,
      path: uploadResult.key, // R2 key is the path
      size: fileSize,
      type: fileType,
      mimeType: mimetype,
      createdAt: new Date().toISOString(),
    };

    console.log(`✅ File uploaded to R2: ${result.originalName} (${result.type}, ${(result.size / 1024 / 1024).toFixed(2)}MB)`);
    console.log(`   R2 Key: ${uploadResult.key}`);
    console.log(`   R2 URL: ${uploadResult.url}`);

    return result;
  } catch (error: any) {
    console.error('Upload file error:', error);
    throw new GraphQLError(error.message || 'Failed to upload file', {
      extensions: { code: 'INTERNAL_SERVER_ERROR' },
    });
  }
}

export const uploadResolvers = {
  Upload: GraphQLUpload,

  Mutation: {
    // @desc    Upload any file (image, audio, or video)
    // @access  Private
    uploadMediaFile: async (
      _: any,
      { file, projectId, name }: { file: Promise<UploadFile>; projectId?: string; name?: string },
      context: GraphQLContext
    ) => {
      return uploadSingleFile(file, context, undefined, projectId, name);
    },

    // @desc    Upload video file
    // @access  Private
    uploadVideoFile: async (
      _: any,
      { file, projectId, name }: { file: Promise<UploadFile>; projectId?: string; name?: string },
      context: GraphQLContext
    ) => {
      try {
        console.log('\n╔═══════════════════════════════════════════════════════════╗');
        console.log('║   🎬 VIDEO UPLOAD STARTED                                 ║');
        console.log('╚═══════════════════════════════════════════════════════════╝');

        // Upload file to R2
        const uploadResult = await uploadSingleFile(file, context, 'video', projectId, name);

        console.log('📋 Upload result:', {
          filename: uploadResult.filename,
          r2Key: uploadResult.path,
          url: uploadResult.url,
          size: `${(uploadResult.size / 1024 / 1024).toFixed(2)}MB`
        });

        // If projectId is provided, create a Recording in the database
        if (projectId) {
          const { Project, Recording } = await import('../../models/Project');
          const { audioExtractionQueue } = await import('../../queues/audioExtractionQueue');
          const { v4: uuidv4 } = await import('uuid');

          console.log('🔍 Finding project:', projectId);

          const project = await Project.findOne({
            _id: projectId,
            userId: context.user!.userId,
          });

          if (!project) {
            throw new GraphQLError('Project not found', {
              extensions: { code: 'NOT_FOUND' },
            });
          }

          console.log('✅ Project found:', project.name);

          // Create tracks for video
          const videoTrackId = uuidv4();
          const audioTrackId = uuidv4();
          const recordingName = uploadResult.originalName;
          const audioFileName = `${recordingName.replace(/\.[^/.]+$/, '')}.mp3`;

          const tracks: any[] = [
            {
              id: videoTrackId,
              name: uploadResult.filename,
              type: 'video',
              url: uploadResult.path, // R2 key
              duration: 0,
              status: 'ready',
              // ✅ FIXED: No longer hidden - users can see and select video track
            },
            {
              id: audioTrackId,
              name: audioFileName,
              type: 'audio',
              url: '', // Will be set by background job
              duration: 0, // Will be set by background job
              status: 'processing',
            },
          ];

          console.log('📝 Creating recording in database...');
          console.log('   Video track:', { id: videoTrackId, r2Key: uploadResult.path });
          console.log('   Audio track:', { id: audioTrackId, status: 'processing' });

          // Create recording
          const recording = new Recording({
            projectId,
            name: recordingName,
            duration: 0,
            videoUrl: uploadResult.path, // R2 key
            tracks,
            status: 'ready',
          });

          await recording.save();

          console.log('✅ Recording saved:', {
            recordingId: recording._id,
            name: recording.name,
            tracksCount: tracks.length
          });

          // Add recording to project
          project.recordings.push(recording._id as any);
          await project.save();

          console.log('✅ Recording added to project');

          // Queue audio extraction job
          // Pass R2 key - audio extraction service will need to download from R2
          await audioExtractionQueue.add({
            recordingId: String(recording._id),
            videoFilePath: uploadResult.path, // R2 key (will be handled by extraction service)
            recordingName,
            trackId: audioTrackId,
          });

          console.log('🎬 Audio extraction job queued:', {
            recordingId: String(recording._id),
            trackId: audioTrackId,
            r2Key: uploadResult.path
          });

          console.log('\n╔═══════════════════════════════════════════════════════════╗');
          console.log('║   ✅ VIDEO UPLOAD COMPLETE                                ║');
          console.log('╚═══════════════════════════════════════════════════════════╝\n');

          return {
            ...uploadResult,
            recordingId: String(recording._id),
          };
        }

        return uploadResult;
      } catch (error: any) {
        console.error('\n╔═══════════════════════════════════════════════════════════╗');
        console.error('║   ❌ VIDEO UPLOAD FAILED                                  ║');
        console.error('╚═══════════════════════════════════════════════════════════╝');
        console.error('Error details:', error);
        console.error('Stack trace:', error.stack);

        throw new GraphQLError(error.message || 'Failed to upload video file', {
          extensions: {
            code: 'INTERNAL_SERVER_ERROR',
            originalError: error
          },
        });
      }
    },

    // @desc    Upload audio file
    // @access  Private
    uploadAudioFile: async (
      _: any,
      { file, projectId, name }: { file: Promise<UploadFile>; projectId?: string; name?: string },
      context: GraphQLContext
    ) => {
      try {
        console.log('\n╔═══════════════════════════════════════════════════════════╗');
        console.log('║   🎵 AUDIO UPLOAD STARTED                                 ║');
        console.log('╚═══════════════════════════════════════════════════════════╝');

        // Upload file to R2
        const uploadResult = await uploadSingleFile(file, context, 'audio', projectId, name);

        console.log('📋 Upload result:', {
          filename: uploadResult.filename,
          r2Key: uploadResult.path,
          url: uploadResult.url,
          size: `${(uploadResult.size / 1024 / 1024).toFixed(2)}MB`
        });

        // If projectId is provided, create a Recording in the database
        if (projectId) {
          const { Project, Recording } = await import('../../models/Project');
          const { waveformQueue } = await import('../../queues/waveformQueue');
          const { getIO } = await import('../../services/socketService');
          const { v4: uuidv4 } = await import('uuid');

          console.log('🔍 Finding project:', projectId);

          const project = await Project.findOne({
            _id: projectId,
            userId: context.user!.userId,
          });

          if (!project) {
            throw new GraphQLError('Project not found', {
              extensions: { code: 'NOT_FOUND' },
            });
          }

          console.log('✅ Project found:', project.name);

          // Create audio track
          const audioTrackId = uuidv4();
          const recordingName = uploadResult.originalName;

          const tracks: any[] = [
            {
              id: audioTrackId,
              name: 'Speaker 1', // Default speaker name
              type: 'audio',
              url: uploadResult.path, // R2 key
              duration: 0, // Will be updated by waveform service
              speakerName: 'Speaker 1',
              status: 'ready',
            },
          ];

          console.log('📝 Creating recording in database...');
          console.log('   Audio track:', { id: audioTrackId, name: 'Speaker 1', r2Key: uploadResult.path });

          // Create recording
          const recording = new Recording({
            projectId,
            name: recordingName,
            duration: 0,
            tracks,
            status: 'ready',
          });

          await recording.save();

          console.log('✅ Recording saved:', {
            recordingId: recording._id,
            name: recording.name,
            tracksCount: tracks.length
          });

          // Add recording to project
          project.recordings.push(recording._id as any);
          await project.save();

          console.log('✅ Recording added to project');

          // Queue waveform generation
          // Pass R2 key - waveform service will need to download from R2
          const io = getIO();

          const job = await waveformQueue.add({
            recordingId: String(recording._id),
            trackId: audioTrackId,
            audioFilePath: uploadResult.path, // R2 key (will be handled by waveform service)
          });

          // Get queue position
          const waitingJobs = await waveformQueue.getWaiting();
          const queuePosition = waitingJobs.findIndex((j: any) => j.id === job.id) + 1;

          console.log('🎵 Waveform generation job queued:', {
            recordingId: String(recording._id),
            trackId: audioTrackId,
            jobId: job.id,
            r2Key: uploadResult.path,
            queuePosition: queuePosition > 0 ? queuePosition : 'processing',
          });

          // Emit initial queue position to frontend
          if (queuePosition > 0) {
            io.emit('queue-position-update', {
              recordingId: String(recording._id),
              trackId: audioTrackId,
              position: queuePosition,
              queueType: 'waveform',
              status: `Waveform generation queued - Position #${queuePosition}`,
            });
          }

          console.log('\n╔═══════════════════════════════════════════════════════════╗');
          console.log('║   ✅ AUDIO UPLOAD COMPLETE                                ║');
          console.log('╚═══════════════════════════════════════════════════════════╝\n');

          return {
            ...uploadResult,
            recordingId: String(recording._id),
          };
        }

        return uploadResult;
      } catch (error: any) {
        console.error('\n╔═══════════════════════════════════════════════════════════╗');
        console.error('║   ❌ AUDIO UPLOAD FAILED                                  ║');
        console.error('╚═══════════════════════════════════════════════════════════╝');
        console.error('Error details:', error);
        console.error('Stack trace:', error.stack);

        throw new GraphQLError(error.message || 'Failed to upload audio file', {
          extensions: {
            code: 'INTERNAL_SERVER_ERROR',
            originalError: error
          },
        });
      }
    },

    // @desc    Upload image file
    // @access  Private
    uploadImageFile: async (
      _: any,
      { file, projectId, name }: { file: Promise<UploadFile>; projectId?: string; name?: string },
      context: GraphQLContext
    ) => {
      return uploadSingleFile(file, context, 'image', projectId, name);
    },

    // @desc    Upload multiple files
    // @access  Private
    uploadMediaFiles: async (
      _: any,
      { files, projectId }: { files: Promise<UploadFile>[]; projectId?: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Not authenticated', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      try {
        console.log(`📦 Uploading ${files.length} files...`);

        // Upload all files in parallel
        const results = await Promise.all(
          files.map((file) => uploadSingleFile(file, context, undefined, projectId))
        );

        console.log(`✅ All ${files.length} files uploaded successfully`);

        return results;
      } catch (error: any) {
        console.error('Upload multiple files error:', error);
        throw new GraphQLError('Failed to upload files', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },
  },
};
