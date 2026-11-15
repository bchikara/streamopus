import { GraphQLError } from 'graphql';
import { GraphQLContext } from '../context';
import { r2MultipartService, InitiateUploadParams } from '../../services/r2Service';
import { MultipartUpload } from '../../models/MultipartUpload';
import { Track } from '../../models/Track';
import { createRecordingFromUpload } from '../../services/uploadRecordingService';
import { logger } from '../../utils/logger';
import { canUploadTo, findSessionRole } from '../../services/sessionAccess';
import { refuseStorage } from '../../services/usage';

function requireAuth(context: GraphQLContext): void {
  if (!context.user) {
    throw new GraphQLError('Authentication required', {
      extensions: { code: 'UNAUTHENTICATED' },
    });
  }
}

function forbidden(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: 'FORBIDDEN' } });
}

/** A file can only go into a project the caller owns or is crew on (via that session). */
async function assertMayInitiate(userId: string, projectId?: string, sessionId?: string): Promise<void> {
  if (projectId) {
    if (!(await canUploadTo(userId, projectId, sessionId))) throw forbidden('You cannot upload into this project');
    return;
  }
  if (sessionId && !(await findSessionRole(sessionId, userId))) throw forbidden('You are not on this session');
}

/** Parts, finalize and abort act only on the caller's own upload. */
async function assertOwnUpload(uploadId: string, userId: string): Promise<void> {
  const upload = await MultipartUpload.findOne({ uploadId }).select('userId');
  if (!upload) throw new GraphQLError('Upload not found', { extensions: { code: 'NOT_FOUND' } });
  if (String(upload.userId) !== String(userId)) throw forbidden('This upload belongs to someone else');
}

const multipartUploadResolvers = {
  Query: {
    multipartUploadStatus: async (_: unknown, { uploadId }: { uploadId: string }, context: GraphQLContext) => {
      requireAuth(context);
      await assertOwnUpload(uploadId, context.user!.userId);
      return r2MultipartService.getUploadStatus(uploadId);
    },

    myUploads: async (_: unknown, { status }: { status?: string }, context: GraphQLContext) => {
      requireAuth(context);
      const query: Record<string, unknown> = { userId: context.user!.userId };
      if (status) query.status = status;

      const uploads = await MultipartUpload.find(query).sort({ createdAt: -1 }).limit(50);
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
    initiateMultipartUpload: async (_: unknown, { input }: { input: Omit<InitiateUploadParams, 'userId'> }, context: GraphQLContext) => {
      requireAuth(context);
      await assertMayInitiate(context.user!.userId, input.projectId, input.sessionId);
      logger.debug('MultipartUpload initiating', { userId: context.user!.userId });
      // Storage limits apply to added files, never to studio takes (those carry a session).
      if (!input.sessionId) {
        const refused = await refuseStorage(context.user!.userId, Number((input as { fileSize?: number }).fileSize) || 0);
        if (refused) throw new GraphQLError(refused, { extensions: { code: 'PLAN_LIMIT', limit: 'storage' } });
      }
      return r2MultipartService.initiateUpload({ userId: context.user!.userId, ...input });
    },

    getPresignedUploadUrl: async (_: unknown, { uploadId, partNumber }: { uploadId: string; partNumber: number }, context: GraphQLContext) => {
      requireAuth(context);
      await assertOwnUpload(uploadId, context.user!.userId);
      return r2MultipartService.getPresignedUploadUrl({ uploadId, partNumber });
    },

    completePart: async (_: unknown, { input }: { input: { uploadId: string; partNumber: number; ETag: string; size: number } }, context: GraphQLContext) => {
      requireAuth(context);
      await assertOwnUpload(input.uploadId, context.user!.userId);
      return r2MultipartService.completePart(input);
    },

    finalizeMultipartUpload: async (_: unknown, { uploadId }: { uploadId: string }, context: GraphQLContext) => {
      requireAuth(context);
      await assertOwnUpload(uploadId, context.user!.userId);
      const result = await r2MultipartService.finalizeUpload({ uploadId });

      const upload = await MultipartUpload.findOne({ uploadId });
      if (!upload) {
        throw new GraphQLError('Upload not found', { extensions: { code: 'NOT_FOUND' } });
      }

      // A studio take segment is one piece of a take, not a recording. Minting a
      // Recording here is what used to turn a reconnect into a truncated,
      // "finalized" take. Segments are assembled by POST /api/recordings/takes/
      // :clientId/complete once the client has declared every segment.
      if (upload.segmentIndex !== undefined && upload.segmentIndex !== null) {
        return { ...result, recordingId: null };
      }

      const recording = await createRecordingFromUpload(upload, result.key);
      logger.debug('MultipartUpload recording created', { id: recording._id });

      return { ...result, recordingId: recording._id };
    },

    abortMultipartUpload: async (_: unknown, { uploadId }: { uploadId: string }, context: GraphQLContext) => {
      requireAuth(context);
      await assertOwnUpload(uploadId, context.user!.userId);
      return r2MultipartService.abortUpload(uploadId);
    },

    generateTrackTranscript: async (_: unknown, { trackId }: { trackId: string }, context: GraphQLContext) => {
      requireAuth(context);
      const track = await Track.findById(trackId);
      if (!track) {
        throw new GraphQLError('Track not found', { extensions: { code: 'NOT_FOUND' } });
      }
      return { success: true, message: 'Transcript generation queued. This may take a few minutes.' };
    },
  },
};

export default multipartUploadResolvers;
