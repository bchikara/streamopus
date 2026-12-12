import { Request, Response } from 'express';
import { r2MultipartService, type InitiateUploadParams } from '../services/r2Service';
import { MultipartUpload, type IMultipartUpload } from '../models/MultipartUpload';
import { createRecordingFromFile } from '../services/uploadRecordingService';
import { attachFile, parseSlot, slotOpen } from '../services/multitrack/multitrackImport';
import { deleteObject, getPresignedDownloadUrl } from '../services/r2Service';
import { admitFile, tooLarge } from '../services/media/admit';
import { canUploadTo, findSessionRole } from '../services/sessionAccess';
import { refuseStorage } from '../services/usage';
import { canInProject } from '../services/workspaceAccess';
import { logger } from '../utils/logger';
import { cleanFingerprint, cleanPartSize } from '../services/multipartResume/resumable';
import { listOpenUploads } from '../services/multipartResume/openUploads';
import { policyForSession } from '../services/recordingPolicy';
import { mayRecordLocally, NO_LOCAL_MESSAGE } from '../utils/recordingPolicy';
import mongoose from 'mongoose';
import Session from '../models/Session';
import { leftOutNow, NEEDS_ANCHOR, resumeRefusal, segmentRefusal, stampOf, type TakeStamp } from '../utils/recordSelection';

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
  const upload = await MultipartUpload.findOne({ uploadId }).select('userId phoneUploadId phoneCameraId');
  if (!upload) throw new HttpError(404, 'Upload not found');
  if (String(upload.userId) !== me(req)) throw new HttpError(403, 'This upload belongs to someone else');
  // A phone link reaches only the uploads made with that same link.
  if (req.phoneUpload && String(upload.phoneUploadId ?? '') !== req.phoneUpload.id) throw new HttpError(403, 'This upload belongs to someone else');
  // A phone camera reaches only its own take segments.
  if (req.phoneCamera && String(upload.phoneCameraId ?? '') !== req.phoneCamera.id) throw new HttpError(403, 'This upload belongs to someone else');
  return uploadId;
}

/** A phone link adds whole files to its one show, nothing else (no take segments, no multitrack slots). */
function phoneMayStart(req: Request, input: { projectId?: string; sessionId?: string; multitrack?: string; recordingClientId?: string }): void {
  const phone = req.phoneUpload;
  if (!phone) return;
  if (input.sessionId || input.recordingClientId || input.multitrack !== undefined || String(input.projectId ?? '') !== phone.projectId) {
    throw new HttpError(403, 'This link only adds files to its show.');
  }
}

/**
 * A phone camera uploads only its own stream of a take of its session that
 * the server told it to record (services/phoneCamera.ts phoneTake), also after
 * that take ended (a segment starts uploading when it is full or over).
 * Nobody else uploads that stream.
 */
async function cameraMayStart(req: Request, input: { projectId?: string; sessionId?: string; recordingClientId?: string; streamType?: string; segmentIndex?: unknown; multitrack?: string }): Promise<void> {
  const cam = req.phoneCamera;
  if (!cam) {
    if (input.streamType === 'phone') throw new HttpError(403, 'That stream is only for a phone camera.');
    return;
  }
  const take = String(input.recordingClientId ?? '');
  const shaped = input.streamType === 'phone' && Number.isInteger(Number(input.segmentIndex)) && input.multitrack === undefined
    && String(input.sessionId ?? '') === cam.sessionId && Boolean(cam.projectId) && String(input.projectId ?? '') === cam.projectId && take.length > 0;
  if (!shaped) throw new HttpError(403, 'This phone only records its own camera for this show.');
  if (!cam.takes.includes(take)) throw new HttpError(403, 'This phone was not asked to record that take.');
}

/** A take segment from someone the session's recording policy keeps from recording locally (403). Exported for its check. */
export async function refuseLocalCopy(sessionId: string, userId: string): Promise<void> {
  const access = await findSessionRole(sessionId, userId);
  if (access && !mayRecordLocally(access.role, await policyForSession(sessionId))) throw new HttpError(403, NO_LOCAL_MESSAGE);
}

/** An earlier take segment of this person, this session and this take, started before the take ended (the server set takeSegment). */
export async function hasTakeAnchor(sessionId: string, userId: string, takeId: string, endedAt: number | undefined): Promise<boolean> {
  if (!endedAt || !mongoose.Types.ObjectId.isValid(userId)) return false;
  const found = await MultipartUpload.exists({
    userId, sessionId, recordingClientId: takeId, takeSegment: true,
    status: { $in: ['pending', 'uploading', 'completed'] }, createdAt: { $lt: new Date(endedAt) },
  });
  return Boolean(found);
}

/** Resuming a take segment (a part URL) of a take that ended, for someone left out (utils/recordSelection.ts resumeRefusal). Exported for its check. */
export async function refuseLateResume(uploadId: string, now = Date.now()): Promise<void> {
  const u = await MultipartUpload.findOne({ uploadId }).select('userId sessionId recordingClientId takeSegment createdAt').lean<{ userId: unknown; sessionId?: unknown; recordingClientId?: string; takeSegment?: boolean; createdAt: Date }>();
  if (!u?.takeSegment || !u.sessionId) return;
  const s = await Session.findById(u.sessionId).select('userId recordingTakes recordSkip').lean<{ userId?: unknown; recordingTakes?: TakeStamp[]; recordSkip?: unknown }>();
  if (!s) return;
  const userId = String(u.userId);
  const why = resumeRefusal({ stamp: stampOf(s.recordingTakes, u.recordingClientId), history: s.recordingTakes, current: s.recordSkip, isHost: String(s.userId) === userId, userId, createdAt: new Date(u.createdAt).getTime(), now });
  if (why) throw new HttpError(403, why);
}

/** Take fields on an upload that is not a take segment are dropped, so it can never stand for one. */
function dropTakeFields(input: { recordingClientId?: string; streamType?: unknown; segmentIndex?: unknown; segmentStartMs?: unknown }): void {
  delete input.recordingClientId;
  delete input.streamType;
  delete input.segmentIndex;
  delete input.segmentStartMs;
}

/**
 * A take segment of a take this session never started, or of a source the host left out of that take (403;
 * utils/recordSelection.ts segmentRefusal); a phone camera counts as its owner's camera. Exported for its check.
 */
export async function refuseLeftOut(sessionId: string, userId: string, takeId: unknown, stream: unknown, segmentIndex?: unknown): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return;
  const s = await Session.findById(sessionId).select('userId recordingTakes recordSkip recordingActive activeRecordingId').lean<{ userId?: unknown; recordingTakes?: TakeStamp[]; recordSkip?: unknown; recordingActive?: boolean; activeRecordingId?: string }>();
  if (!s) return;
  const isHost = String(s.userId) === userId;
  const why = segmentRefusal({
    history: s.recordingTakes, current: s.recordSkip, isHost, takeId, userId, stream,
    activeTakeId: s.recordingActive ? s.activeRecordingId : null, now: Date.now(),
  });
  if (why === NEEDS_ANCHOR) {
    // A take that just ended: only one this person took part in, as the server saw it (on stage at its start or end),
    // or was already uploading take segments to, in this session, before it ended. Neither can be made by the browser.
    const stamp = stampOf(s.recordingTakes, takeId);
    const tookPart = (stamp?.people ?? []).includes(userId) || await hasTakeAnchor(sessionId, userId, String(takeId), stamp?.endedAt);
    // A new segment only: one already in is never replaced after the take ended.
    const already = Number.isInteger(Number(segmentIndex)) && await MultipartUpload.exists({ userId, sessionId, recordingClientId: String(takeId), streamType: String(stream), segmentIndex: Number(segmentIndex), status: 'completed' });
    if (!tookPart || already) throw new HttpError(403, 'That take is not running in this session.');
  } else if (why) throw new HttpError(403, why);
  // Someone left out may hold one upload per segment (security review round 5): no reserving a second upload of
  // an index (pending or not) to fill later. The browser resumes under the same uploadId.
  if (!isHost && Number.isInteger(Number(segmentIndex)) && leftOutNow({ history: s.recordingTakes, current: s.recordSkip, userId })) {
    const held = await MultipartUpload.exists({ userId, sessionId, recordingClientId: String(takeId), streamType: String(stream), segmentIndex: Number(segmentIndex), status: { $in: ['pending', 'uploading', 'completed'] } });
    if (held) throw new HttpError(409, 'That segment is already being uploaded. Resume it instead.');
  }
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

const FIELDS = ['projectId', 'sessionId', 'recordingClientId', 'streamType', 'segmentIndex', 'segmentStartMs', 'fileName', 'fileSize', 'fileType', 'mimeType', 'totalParts', 'multitrack', 'fingerprint', 'partSize'] as const;

/** POST /api/uploads/multipart */
export const initiate = handle(async (req) => {
  const body = req.body as Record<string, unknown>;
  const input = Object.fromEntries(FIELDS.filter((k) => body[k] !== undefined && body[k] !== null).map((k) => [k, body[k]])) as Omit<InitiateUploadParams, 'userId'>;
  const str = (v: unknown, max: number) => v === undefined || (typeof v === 'string' && v.length > 0 && v.length <= max);
  const parts = Number(input.totalParts);
  if (!str(input.projectId, 64) || !str(input.sessionId, 64) || !str(input.recordingClientId, 100) || typeof input.fileName !== 'string' || !str(input.fileName, 255)
    || !['video', 'audio', 'image'].includes(String(input.fileType)) || !Number.isInteger(parts) || parts < 1 || parts > 10000
    || !(Number(input.fileSize) >= 0)) {
    throw new HttpError(400, 'Invalid upload');
  }
  // A file the browser could not name a type for (no extension) is read by content at finalize.
  if (typeof input.mimeType !== 'string' || !input.mimeType) input.mimeType = 'application/octet-stream';
  // Every upload belongs to a show or a session, so it is counted and can be deleted.
  if (!input.projectId && !input.sessionId) throw new HttpError(400, 'Choose a show for this upload');
  phoneMayStart(req, input);
  await cameraMayStart(req, input);
  if (input.projectId) {
    if (!(await canUploadTo(me(req), input.projectId, input.sessionId))) throw new HttpError(403, 'You cannot upload into this project');
  } else if (input.sessionId && !(await findSessionRole(input.sessionId, me(req)))) {
    throw new HttpError(403, 'You are not on this session');
  }
  // Someone else's show (a guest's own camera and mic in the host's session):
  // only take segments, never whole recordings added to the host's Library.
  const ownsShow = Boolean(input.projectId) && await canInProject(me(req), input.projectId, 'edit');
  const isTakeSegment = Boolean(input.sessionId && input.recordingClientId && input.streamType) && Number.isInteger(Number(input.segmentIndex));
  if (!ownsShow && !isTakeSegment) throw new HttpError(403, 'You cannot upload into this project');
  // Only a take segment carries a take id and stream (security review 2026-12-11): an ordinary upload can never name a take.
  if (!isTakeSegment) dropTakeFields(input);
  // The webinar's recording policy may keep guests' local copies off (utils/recordingPolicy.ts): their segments are refused.
  if (isTakeSegment && input.sessionId) await refuseLocalCopy(input.sessionId, me(req));
  // A source the host left out of this take (utils/recordSelection.ts) is refused, whatever the browser sends.
  // A phone camera is its owner's camera (its take is already one the server gave it).
  if (isTakeSegment && input.sessionId) await refuseLeftOut(input.sessionId, req.phoneCamera ? String(req.phoneCamera.userId) : me(req), input.recordingClientId, input.streamType, input.segmentIndex);
  // One file of several imported together: only into an empty slot of a take in this person's show.
  if (input.multitrack !== undefined) {
    const slot = parseSlot(input.multitrack);
    if (isTakeSegment || !slot || !(await slotOpen(me(req), slot.recordingId, slot.slot))) throw new HttpError(409, 'This file is not expected for that recording.');
  }
  // Resuming after a reload: only well-formed values are kept, and only for added files.
  input.fingerprint = input.sessionId ? undefined : cleanFingerprint(input.fingerprint);
  input.partSize = input.sessionId ? undefined : cleanPartSize(input.partSize);
  // Size and storage limits apply to added files, never to studio takes (those carry a session).
  if (!input.sessionId) {
    const large = tooLarge(Number(input.fileSize) || 0);
    if (large) throw new HttpError(413, large);
    const refused = await refuseStorage(me(req), Number((input as { fileSize?: number }).fileSize) || 0);
    if (refused) throw new HttpError(402, refused);
  }
  const started = await r2MultipartService.initiateUpload({ userId: me(req), ...input });
  if (isTakeSegment) await MultipartUpload.updateOne({ uploadId: started.uploadId }, { $set: { takeSegment: true } });
  if (req.phoneUpload) await MultipartUpload.updateOne({ uploadId: started.uploadId }, { $set: { phoneUploadId: req.phoneUpload.id } });
  if (req.phoneCamera) await MultipartUpload.updateOne({ uploadId: started.uploadId }, { $set: { phoneCameraId: req.phoneCamera.id } });
  return started;
});

/** POST /api/uploads/multipart/:uploadId/part-url {partNumber} */
export const partUrl = handle(async (req) => {
  const uploadId = await ownUpload(req);
  const partNumber = Number((req.body as { partNumber?: unknown }).partNumber);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000) throw new HttpError(400, 'partNumber must be 1 to 10000');
  await refuseLateResume(uploadId);
  return r2MultipartService.getPresignedUploadUrl({ uploadId, partNumber });
});

/** POST /api/uploads/multipart/:uploadId/parts {partNumber, ETag, size} */
export const completePart = handle(async (req) => {
  const uploadId = await ownUpload(req);
  const { partNumber, ETag, size } = req.body as { partNumber?: unknown; ETag?: unknown; size?: unknown };
  if (!Number.isInteger(Number(partNumber)) || typeof ETag !== 'string') throw new HttpError(400, 'partNumber and ETag are required');
  return r2MultipartService.completePart({ uploadId, partNumber: Number(partNumber), ETag, size: Number(size) || 0 });
});

/**
 * A take segment streams while it records, so its part count is only known at
 * the end: the browser declares it here ({ totalParts }), and every part from
 * 1 to that count must be in. A repeat after a lost answer finds it completed.
 */
async function settleSegmentParts(uploadId: string, declared: unknown): Promise<{ done: boolean; key?: string }> {
  const upload = await MultipartUpload.findOne({ uploadId });
  if (!upload || upload.segmentIndex === undefined || upload.segmentIndex === null) return { done: false };
  if (upload.status === 'completed') return { done: true, key: upload.key };
  const total = Number(declared);
  if (declared === undefined || declared === null) return { done: false };
  if (!Number.isInteger(total) || total < 1 || total > 10_000) throw new HttpError(400, 'totalParts must be 1 to 10000');
  const have = new Set(upload.completedParts.map((p) => p.partNumber));
  const missing = Array.from({ length: total }, (_, i) => i + 1).filter((n) => !have.has(n));
  if (missing.length) throw new HttpError(409, `Parts not uploaded yet: ${missing.slice(0, 20).join(',')}`);
  if (upload.completedParts.length !== total) {
    // Parts past the declared end (should not happen) would make R2 build a different file: refuse.
    throw new HttpError(409, 'More parts than declared');
  }
  if (upload.totalParts !== total) await MultipartUpload.updateOne({ _id: upload._id }, { $set: { totalParts: total } });
  return { done: false };
}

/** POST /api/uploads/multipart/:uploadId/finalize [{ totalParts } for a streamed take segment] */
export const finalize = handle(async (req) => {
  const uploadId = await ownUpload(req);
  const settled = await settleSegmentParts(uploadId, (req.body as { totalParts?: unknown } | undefined)?.totalParts);
  if (settled.done) return { success: true, message: 'Upload finalized', key: settled.key, recordingId: null };
  const result = await r2MultipartService.finalizeUpload({ uploadId });
  const upload = await MultipartUpload.findOne({ uploadId });
  if (!upload) throw new HttpError(404, 'Upload not found');
  // A studio take segment is one piece of a take, assembled later by
  // POST /api/recordings/takes/:clientId/complete; only whole files become recordings.
  if (upload.segmentIndex !== undefined && upload.segmentIndex !== null) return { ...result, recordingId: null };
  const recording = await addWholeFile(upload, result.key);
  await MultipartUpload.updateOne({ _id: upload._id }, { $set: { recordingId: recording._id } });
  return { ...result, recordingId: String(recording._id) };
});

/**
 * A whole file added to the Library: checked again now that its real size is
 * known, read by content, then the same service as the one-request route.
 * A refused file is removed from storage at once.
 */
async function addWholeFile(upload: IMultipartUpload, key: string) {
  const refuse = async (status: number, message: string): Promise<never> => {
    await deleteObject(key);
    await MultipartUpload.updateOne({ _id: upload._id }, { $set: { status: 'failed', error: message.slice(0, 500) } });
    throw new HttpError(status, message);
  };
  const size = Number(upload.fileSize) || 0;
  const large = upload.sessionId ? null : tooLarge(size);
  if (large) return refuse(413, large);
  const storage = upload.sessionId ? null : await refuseStorage(String(upload.userId), size);
  if (storage) return refuse(402, storage);
  const hint = { kind: upload.fileType === 'audio' ? 'audio' as const : 'video' as const, mimeType: upload.mimeType || 'application/octet-stream' };
  const admitted = await admitFile(await getPresignedDownloadUrl(key, 900), hint);
  if (!admitted.ok) return refuse(admitted.status, admitted.message);
  const slot = parseSlot(upload.multitrack);
  if (slot) {
    // The slot was taken or the take went away meanwhile: the file is not kept.
    if (!(await slotOpen(String(upload.userId), slot.recordingId, slot.slot))) return refuse(409, 'This file is not expected for that recording.');
    return attachFile({ userId: String(upload.userId), recordingId: slot.recordingId, slot: slot.slot, r2Key: key, size, probe: admitted.probe });
  }
  return createRecordingFromFile({
    userId: String(upload.userId), projectId: String(upload.projectId), ...(upload.sessionId ? { sessionId: String(upload.sessionId) } : {}),
    name: upload.fileName, size, r2Key: key, probe: admitted.probe, origin: upload.phoneUploadId ? 'phone' : 'upload',
  });
}

/** GET /api/uploads/multipart: the caller's added files whose upload stopped part way, with the parts already in (a phone: its link's only). */
export const listOpen = handle(async (req) => ({ success: true, uploads: req.phoneCamera ? [] : await listOpenUploads(me(req), Date.now(), req.phoneUpload?.id) }));

/** DELETE /api/uploads/multipart/:uploadId */
export const abort = handle(async (req) => r2MultipartService.abortUpload(await ownUpload(req)));

/** GET /api/uploads/multipart/:uploadId */
export const status = handle(async (req) => r2MultipartService.getUploadStatus(await ownUpload(req)));
