import { Request, Response } from 'express';
import { r2MultipartService, type InitiateUploadParams } from '../services/r2Service';
import { MultipartUpload } from '../models/MultipartUpload';
import { createRecordingFromUpload } from '../services/uploadRecordingService';
import { canUploadTo, findSessionRole } from '../services/sessionAccess';
import { refuseStorage } from '../services/usage';
import { logger } from '../utils/logger';

/**
 * Resumable (multipart) uploads straight to the bucket, over REST: the studio
 * recorder's take segments and large files added in the Library. Same checks
 * as the GraphQL version it replaces: a file only goes into a show you own or
 * are on the session of, and every later step acts only on your own upload.
 */

class HttpError extends Error { constructor(readonly status: number, message: string) { super(message); } }

const me = (req: Request) => String(req.user?.userId);

async function ownUpload(req: Request): Promise<string> {
  const uploadId = req.params.uploadId;
  const upload = await MultipartUpload.findOne({ uploadId }).select('userId');
  if (!upload) throw new HttpError(404, 'Upload not found');
  if (String(upload.userId) !== me(req)) throw new HttpError(403, 'This upload belongs to someone else');
  return uploadId;
}

function handle(fn: (req: Request) => Promise<unknown>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      res.json(await fn(req));
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) logger.error('Multipart upload request failed', e as Error);
      res.status(status).json({ success: false, message: status === 500 ? 'Upload request failed' : (e as Error).message, ...(e instanceof HttpError && status === 402 ? { limit: 'storage' } : {}) });
    }
  };
}

const FIELDS = ['projectId', 'sessionId', 'recordingClientId', 'streamType', 'segmentIndex', 'segmentStartMs', 'fileName', 'fileSize', 'fileType', 'mimeType', 'totalParts'] as const;

/** POST /api/uploads/multipart */
export const initiate = handle(async (req) => {
  const body = req.body as Record<string, unknown>;
  const input = Object.fromEntries(FIELDS.filter((k) => body[k] !== undefined && body[k] !== null).map((k) => [k, body[k]])) as Omit<InitiateUploadParams, 'userId'>;
  if (input.projectId) {
    if (!(await canUploadTo(me(req), input.projectId, input.sessionId))) throw new HttpError(403, 'You cannot upload into this project');
  } else if (input.sessionId && !(await findSessionRole(input.sessionId, me(req)))) {
    throw new HttpError(403, 'You are not on this session');
  }
  // Storage limits apply to added files, never to studio takes (those carry a session).
  if (!input.sessionId) {
    const refused = await refuseStorage(me(req), Number((input as { fileSize?: number }).fileSize) || 0);
    if (refused) throw new HttpError(402, refused);
  }
  return r2MultipartService.initiateUpload({ userId: me(req), ...input });
});

/** POST /api/uploads/multipart/:uploadId/part-url {partNumber} */
export const partUrl = handle(async (req) => {
  const uploadId = await ownUpload(req);
  const partNumber = Number((req.body as { partNumber?: unknown }).partNumber);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000) throw new HttpError(400, 'partNumber must be 1 to 10000');
  return r2MultipartService.getPresignedUploadUrl({ uploadId, partNumber });
});

/** POST /api/uploads/multipart/:uploadId/parts {partNumber, ETag, size} */
export const completePart = handle(async (req) => {
  const uploadId = await ownUpload(req);
  const { partNumber, ETag, size } = req.body as { partNumber?: unknown; ETag?: unknown; size?: unknown };
  if (!Number.isInteger(Number(partNumber)) || typeof ETag !== 'string') throw new HttpError(400, 'partNumber and ETag are required');
  return r2MultipartService.completePart({ uploadId, partNumber: Number(partNumber), ETag, size: Number(size) || 0 });
});

/** POST /api/uploads/multipart/:uploadId/finalize */
export const finalize = handle(async (req) => {
  const uploadId = await ownUpload(req);
  const result = await r2MultipartService.finalizeUpload({ uploadId });
  const upload = await MultipartUpload.findOne({ uploadId });
  if (!upload) throw new HttpError(404, 'Upload not found');
  // A studio take segment is one piece of a take, assembled later by
  // POST /api/recordings/takes/:clientId/complete; only whole files become recordings.
  if (upload.segmentIndex !== undefined && upload.segmentIndex !== null) return { ...result, recordingId: null };
  const recording = await createRecordingFromUpload(upload, result.key);
  return { ...result, recordingId: String(recording._id) };
});

/** DELETE /api/uploads/multipart/:uploadId */
export const abort = handle(async (req) => r2MultipartService.abortUpload(await ownUpload(req)));

/** GET /api/uploads/multipart/:uploadId */
export const status = handle(async (req) => r2MultipartService.getUploadStatus(await ownUpload(req)));
