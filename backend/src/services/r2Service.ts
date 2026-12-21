import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { v4 as uuidv4 } from 'uuid';
import { Readable } from 'stream';
import path from 'path';
import fs from 'fs/promises';
import { createWriteStream } from 'fs';
import { pipeline } from 'stream/promises';
import { MultipartUpload } from '../models/MultipartUpload';
import type { DirectUploadParams, InitiateUploadParams } from '../types/services';
import { staleUploadQuery } from './multipartResume/resumable';
import { logger } from '../utils/logger';
import { bump } from './monitoring/signals';
import { assertWritable } from '../startup/readOnlyGuard';
import { isInUse, pathsInUse, sweepJobFolders } from './tempOwners';
import { attemptSignal } from './jobAttempt';

export type { DirectUploadParams, InitiateUploadParams } from '../types/services';

const s3 = new S3Client({
  region: 'auto',
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  },
  forcePathStyle: true,
});

// Storage errors for /health/ready and the R2 alert (docs/OPS_MONITORING.md): server-side (5xx) and network
// failures only; a 404 on a lookup is an answer, not an outage.
s3.middlewareStack.add((next) => async (args) => {
  try {
    return await next(args);
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === undefined || status >= 500) bump('r2-error');
    throw error;
  }
}, { step: 'initialize', name: 'cueStorageErrors' });

const BUCKET = process.env.R2_BUCKET_NAME || 'opus';

function publicUrl(key: string): string {
  return `https://${BUCKET}.r2.cloudflarestorage.com/${key}`;
}

// ─── Health and backups ──────────────────────────────────────────────────────

/** Can the API reach its storage bucket? (health check) */
export async function storageReachable(): Promise<boolean> {
  try { await s3.send(new HeadBucketCommand({ Bucket: BUCKET })); return true; } catch { return false; }
}

/** Store a local file at a key (database backups). */
export async function putFile(key: string, filePath: string, contentType = 'application/gzip'): Promise<void> {
  const body = await fs.readFile(filePath);
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: contentType }));
}

/** Store bytes already in memory at a key (imported show pack files, services/packs). */
export async function putBuffer(key: string, body: Buffer, contentType: string): Promise<void> {
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: contentType, ContentLength: body.length }));
}

/** Store a local file at a key without reading it into memory (large media: browser copies of uploads). */
export async function putFileStreamed(key: string, filePath: string, contentType: string): Promise<number> {
  const { size } = await fs.stat(filePath);
  const { createReadStream } = await import('fs');
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: createReadStream(filePath), ContentType: contentType, ContentLength: size }));
  return size;
}

/** Download a key to a local file. */
export async function getFile(key: string, filePath: string): Promise<void> {
  const r = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  await pipeline(r.Body as Readable, createWriteStream(filePath));
}

/** A small object read into memory; null when missing or larger than `maxBytes`. */
export async function getSmallObject(key: string, maxBytes: number): Promise<Buffer | null> {
  try {
    const r = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    if (r.ContentLength && r.ContentLength > maxBytes) { (r.Body as Readable).destroy(); return null; }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of r.Body as Readable) {
      const b = Buffer.from(chunk as Uint8Array);
      size += b.length;
      if (size > maxBytes) { (r.Body as Readable).destroy(); return null; }
      chunks.push(b);
    }
    return Buffer.concat(chunks);
  } catch {
    return null;
  }
}

/** A stored object's size in bytes, or null when it is missing (the content export plans its parts from these). */
export async function objectSize(key: string): Promise<number | null> {
  try {
    const r = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    return typeof r.ContentLength === 'number' ? r.ContentLength : null;
  } catch {
    return null;
  }
}

/** Keys under a prefix with their dates, oldest first. */
export async function listKeys(prefix: string): Promise<Array<{ key: string; at: Date; size: number }>> {
  const out: Array<{ key: string; at: Date; size: number }> = [];
  let token: string | undefined;
  do {
    const r = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, ContinuationToken: token }));
    for (const o of r.Contents ?? []) if (o.Key) out.push({ key: o.Key, at: o.LastModified ?? new Date(0), size: o.Size ?? 0 });
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

// ─── Direct (small-file) upload ──────────────────────────────────────────────

export async function uploadDirect(params: DirectUploadParams): Promise<{ success: boolean; key: string; url: string; size: number }> {
  const { fileName, fileType, mimeType, stream, fileSize, customKey } = params;

  let key: string;
  if (customKey) {
    key = customKey;
  } else {
    key = `uploads/${fileType}/${fileType}_${uuidv4()}.${safeExt(fileName)}`;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const buffer = Buffer.concat(chunks);

  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: buffer, ContentType: mimeType, ContentLength: fileSize }));

  return { success: true, key, url: publicUrl(key), size: fileSize };
}

/** `downloadName` makes the browser save the file under that name instead of opening it. */
export async function getPresignedDownloadUrl(key: string, expiresIn = 3600, downloadName?: string): Promise<string> {
  const disposition = downloadName
    ? { ResponseContentDisposition: `attachment; filename="${downloadName.replace(/[^\w .-]/g, '_')}"` }
    : {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- @smithy/types version conflict between root and backend node_modules forces a cast
  return (getSignedUrl as any)(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key, ...disposition }), { expiresIn });
}

/** A link that plays in the page (`Content-Disposition: inline`, no file name), for players. */
export async function getPresignedInlineUrl(key: string, expiresIn: number): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- @smithy/types version conflict between root and backend node_modules forces a cast
  return (getSignedUrl as any)(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key, ResponseContentDisposition: 'inline' }), { expiresIn });
}

export async function deleteObject(key: string): Promise<boolean> {
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
    return true;
  } catch {
    return false;
  }
}

// ─── Multipart upload ─────────────────────────────────────────────────────────

const TAKE_STREAM_TYPES = new Set(['camera', 'screen', 'screen2', 'screen3', 'audio', 'wav', 'phone', 'music']);

/**
 * Validates the take-segment fields as a unit. A segment needs all three plus a
 * recordingClientId to be assembled later; a partial set would create an upload
 * the stitcher can never place, so it is rejected rather than half-stored.
 */
function takeSegmentFields(params: InitiateUploadParams): Partial<Pick<InitiateUploadParams, 'streamType' | 'segmentIndex' | 'segmentStartMs'>> {
  const { streamType, segmentIndex, segmentStartMs, recordingClientId } = params;
  const given = [streamType, segmentIndex, segmentStartMs].filter((v) => v !== undefined && v !== null).length;
  if (given === 0) return {};
  const valid = given === 3
    && !!recordingClientId
    && TAKE_STREAM_TYPES.has(String(streamType))
    && Number.isInteger(segmentIndex) && (segmentIndex as number) >= 0
    && Number.isFinite(segmentStartMs) && (segmentStartMs as number) >= 0;
  if (!valid) {
    throw new Error('Take segment uploads need recordingClientId, streamType, segmentIndex and segmentStartMs together');
  }
  return { streamType, segmentIndex, segmentStartMs };
}

/**
 * File names come from users; only a short alphanumeric extension may reach
 * an object key or a temp file name (a name like `a.x";cmd;"` once reached a
 * shell through the clip renderer). Media types are limited the same way.
 */
export function safeExt(name: string, fallback = 'bin'): string {
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  return name.includes('.') && /^[a-z0-9]{1,6}$/.test(ext) ? ext : fallback;
}
const MEDIA_TYPE = /^(video|audio)\/[a-z0-9.+-]{1,60}(;\s*codecs=[a-z0-9.,"' +-]{1,100})?$|^image\/(jpeg|png|webp|gif)$/i;
export const safeMediaType = (t: unknown): string => (typeof t === 'string' && MEDIA_TYPE.test(t) ? t : 'application/octet-stream');

export async function initiateMultipartUpload(params: InitiateUploadParams) {
  const { userId, projectId, sessionId, recordingClientId, fileName, fileSize, fileType, mimeType, totalParts, multitrack, fingerprint, partSize } = params;
  const segment = takeSegmentFields(params);
  const key = `uploads/${fileType}/${fileType}_${uuidv4()}.${safeExt(fileName)}`;

  const response = await s3.send(new CreateMultipartUploadCommand({ Bucket: BUCKET, Key: key, ContentType: safeMediaType(mimeType) }));
  if (!response.UploadId) throw new Error('Failed to get upload ID from R2');

  const upload = new MultipartUpload({
    userId, projectId, sessionId, recordingClientId, ...segment, ...(typeof multitrack === 'string' ? { multitrack } : {}),
    ...(fingerprint ? { fingerprint } : {}), ...(partSize ? { partSize } : {}),
    uploadId: response.UploadId, key: response.Key!,
    bucket: BUCKET, fileName, fileSize, fileType, mimeType,
    totalParts, completedParts: [], status: 'uploading',
  });
  await upload.save();

  return { success: true, message: 'Multipart upload initiated', uploadId: response.UploadId, key: response.Key!, mongoId: String(upload._id), totalParts };
}

export async function getPresignedPartUrl(uploadId: string, partNumber: number): Promise<{ success: boolean; url: string; partNumber: number; expiresIn: number }> {
  assertWritable('storage upload link');
  const upload = await MultipartUpload.findOne({ uploadId });
  if (!upload) throw new Error('Upload not found');

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- @smithy/types version conflict between root and backend node_modules forces a cast
  const url = await (getSignedUrl as any)(
    s3,
    new UploadPartCommand({ Bucket: BUCKET, Key: upload.key, UploadId: uploadId, PartNumber: partNumber }),
    { expiresIn: 3600 }
  );
  return { success: true, url, partNumber, expiresIn: 3600 };
}

export async function completeUploadPart(uploadId: string, partNumber: number, ETag: string, size: number) {
  const upload = await MultipartUpload.findOne({ uploadId });
  if (!upload) throw new Error('Upload not found');

  const alreadyDone = upload.completedParts.find((p) => p.partNumber === partNumber);
  if (alreadyDone && alreadyDone.ETag === ETag) return { success: true, message: 'Part already uploaded', progress: upload.getProgress() };

  // A part sent again (a resumed upload re-sending a part whose size did not match):
  // R2 keeps the newest copy, so the record must carry its ETag for finalize.
  if (alreadyDone) {
    alreadyDone.ETag = ETag;
    alreadyDone.size = size;
    alreadyDone.uploadedAt = new Date();
  } else {
    upload.completedParts.push({ partNumber, ETag, size, uploadedAt: new Date() });
  }
  await upload.save();

  return {
    success: true,
    message: `Part ${partNumber} uploaded`,
    partNumber,
    completedParts: upload.completedParts.length,
    totalParts: upload.totalParts,
    progress: upload.getProgress(),
    uploadedSize: upload.getUploadedSize(),
    fileSize: upload.fileSize,
  };
}

export async function finalizeMultipartUpload(uploadId: string) {
  const upload = await MultipartUpload.findOne({ uploadId });
  if (!upload) throw new Error('Upload not found');
  if (!upload.isComplete()) throw new Error(`Upload incomplete: ${upload.completedParts.length}/${upload.totalParts} parts uploaded`);

  const parts = upload.completedParts
    .sort((a, b) => a.partNumber - b.partNumber)
    .map((p) => ({ PartNumber: p.partNumber, ETag: p.ETag }));

  await s3.send(new CompleteMultipartUploadCommand({
    Bucket: BUCKET, Key: upload.key, UploadId: uploadId, MultipartUpload: { Parts: parts },
  }));

  // Storage use is counted from this size, so take the stored object's real
  // size, not the one the browser claimed when the upload began.
  const head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: upload.key })).catch(() => null);
  if (head?.ContentLength !== undefined) upload.fileSize = head.ContentLength;

  upload.status = 'completed';
  upload.completedAt = new Date();
  await upload.save();

  return {
    success: true,
    message: 'Upload finalized',
    key: upload.key,
    bucket: BUCKET,
    url: publicUrl(upload.key),
    fileName: upload.fileName,
    fileSize: upload.fileSize,
    fileType: upload.fileType,
  };
}

export async function abortMultipartUpload(uploadId: string) {
  const upload = await MultipartUpload.findOne({ uploadId });
  if (!upload) throw new Error('Upload not found');

  try {
    await s3.send(new AbortMultipartUploadCommand({ Bucket: BUCKET, Key: upload.key, UploadId: uploadId }));
  } catch (error) {
    // Already gone in R2 (its own lifecycle rule, or aborted before): discarding it is done.
    if ((error as { name?: string }).name !== 'NoSuchUpload') throw error;
  }
  upload.status = 'aborted';
  await upload.save();

  return { success: true, message: 'Upload aborted' };
}

/** The parts R2 holds for an open multipart upload (number, size, ETag), first page of up to 1000. */
async function partsInStorage(key: string, uploadId: string): Promise<Array<{ partNumber: number; size: number; ETag: string }>> {
  const r = await s3.send(new ListPartsCommand({ Bucket: BUCKET, Key: key, UploadId: uploadId, MaxParts: 1000 }));
  return (r.Parts ?? []).filter((p) => p.PartNumber && p.ETag).map((p) => ({ partNumber: p.PartNumber!, size: Number(p.Size ?? 0), ETag: String(p.ETag).replace(/"/g, '') }));
}

/**
 * A take segment's record adopts parts R2 holds that the browser never reported (the tab closed between the PUT
 * and POST .../parts), so a resume sends only what is really missing (frontend lib/upload/partReconcile.ts).
 */
async function adoptStoredParts(upload: InstanceType<typeof MultipartUpload>): Promise<void> {
  if (upload.segmentIndex === undefined || upload.segmentIndex === null || upload.status === 'completed' || upload.status === 'aborted') return;
  try {
    const known = new Set(upload.completedParts.map((p) => p.partNumber));
    const extra = (await partsInStorage(upload.key, upload.uploadId)).filter((p) => !known.has(p.partNumber));
    if (!extra.length) return;
    upload.completedParts.push(...extra.map((p) => ({ ...p, uploadedAt: new Date() })));
    upload.completedParts.sort((a, b) => a.partNumber - b.partNumber);
    await upload.save();
  } catch (error) {
    logger.warn('Could not list stored parts', { uploadId: upload.uploadId, error: (error as Error).message });
  }
}

export async function getUploadStatus(uploadId: string) {
  const upload = await MultipartUpload.findOne({ uploadId });
  if (!upload) throw new Error('Upload not found');
  await adoptStoredParts(upload);

  return {
    parts: upload.completedParts.map((p) => ({ partNumber: p.partNumber, size: p.size })),
    success: true,
    status: upload.status,
    progress: upload.getProgress(),
    completedParts: upload.completedParts.length,
    totalParts: upload.totalParts,
    uploadedSize: upload.getUploadedSize(),
    fileSize: upload.fileSize,
    fileName: upload.fileName,
    error: upload.error,
  };
}

/**
 * Uploads a browser started and never finished (tab closed mid-upload, crash)
 * leave their parts in R2, billed, forever. A file added in the Library can be
 * resumed for 7 days after its last part (the upload tray lists it), so it is
 * aborted after that; a studio take segment after a day, as before
 * (services/multipartResume/resumable.ts staleUploadQuery). One that cannot be aborted
 * (already gone in R2) is marked failed so it is not retried every hour. Runs
 * hourly below. In production, also set the bucket's lifecycle rule to abort
 * incomplete multipart uploads, no sooner than 8 days (prod-storage-r2).
 */
export async function cleanupStaleUploads(now = Date.now()) {
  const staleUploads = await MultipartUpload.find(staleUploadQuery(now));
  let aborted = 0;
  for (const upload of staleUploads) {
    try {
      await abortMultipartUpload(upload.uploadId);
      aborted++;
    } catch (error) {
      await MultipartUpload.updateOne({ _id: upload._id }, { $set: { status: 'failed', error: `Abandoned; abort failed: ${(error as Error).message}`.slice(0, 500) } });
    }
  }
  if (staleUploads.length) logger.info('Stale uploads cleaned', { found: staleUploads.length, aborted });
  return { success: true, cleaned: staleUploads.length, aborted };
}

// ─── File manager (download/upload temp files, used by queues) ────────────────

const TEMP_DIR = path.join(process.cwd(), 'temp');

const MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.avi': 'video/x-msvideo', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
  '.ogg': 'audio/ogg', '.flac': 'audio/flac',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
};

async function ensureTempDir() {
  await fs.mkdir(TEMP_DIR, { recursive: true });
}

export async function downloadFromR2(r2Key: string): Promise<string> {
  await ensureTempDir();
  const localPath = path.join(TEMP_DIR, `${uuidv4()}.${safeExt(r2Key)}`);

  // A job run that timed out (services/jobAttempt.ts) cancels its download instead of finishing it in the background.
  const signal = attemptSignal();
  const response = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: r2Key }), signal ? { abortSignal: signal } : {});
  if (!response.Body) throw new Error('Empty response from R2');

  await pipeline(response.Body as Readable, createWriteStream(localPath), signal ? { signal } : {});
  return localPath;
}

/** Downloads an object to `dest`, written whole or not at all (a half-written copy is never left at `dest`). */
export async function downloadFromR2To(r2Key: string, dest: string): Promise<string> {
  const partial = `${dest}.${uuidv4()}.part`;
  try {
    const response = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: r2Key }));
    if (!response.Body) throw new Error('Empty response from R2');
    await pipeline(response.Body as Readable, createWriteStream(partial));
    await fs.rename(partial, dest);
    return dest;
  } finally {
    await fs.rm(partial, { force: true });
  }
}

export async function uploadFileToR2(localPath: string, fileType: 'video' | 'audio' | 'image'): Promise<{ key: string; url: string }> {
  const fileBuffer = await fs.readFile(localPath);
  const ext = path.extname(localPath);
  const key = `uploads/${fileType}/${fileType}_${uuidv4()}${ext}`;
  const mimeType = MIME_TYPES[ext.toLowerCase()] || 'application/octet-stream';

  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: fileBuffer, ContentType: mimeType, ContentLength: fileBuffer.length }));
  return { key, url: publicUrl(key) };
}

export async function deleteTempFile(localPath: string): Promise<void> {
  try { await fs.unlink(localPath); } catch { /* non-critical */ }
}

/**
 * Removes temp downloads older than an hour, and job folders nobody needs (services/tempOwners.ts).
 * Never a file or folder a waiting, delayed or running job still needs: when that cannot be read, nothing goes.
 */
async function cleanupOldTempFiles() {
  try {
    const inUse = await pathsInUse();
    if (!inUse) return;
    sweepJobFolders(inUse);
    await ensureTempDir();
    const files = await fs.readdir(TEMP_DIR);
    const now = Date.now();
    const oneHour = 60 * 60 * 1000;
    for (const file of files) {
      const filePath = path.join(TEMP_DIR, file);
      const stats = await fs.stat(filePath);
      if (stats.isFile() && now - stats.mtimeMs > oneHour && !isInUse(filePath, inUse)) await fs.unlink(filePath);
    }
  } catch { /* non-critical */ }
}

// The first pass waits a minute, so every queue has registered the files its jobs still need (tempOwners.ts).
setTimeout(() => void cleanupOldTempFiles(), 60 * 1000).unref();
setInterval(cleanupOldTempFiles, 60 * 60 * 1000);
setInterval(() => {
  cleanupStaleUploads().catch((error) => logger.error('Stale upload cleanup failed', { error: (error as Error).message }));
}, 60 * 60 * 1000);

// ─── Legacy class shims (keep old call sites working) ────────────────────────

export const r2DirectUploadService = {
  uploadFile: uploadDirect,
  getPresignedDownloadUrl,
  deleteFile: deleteObject,
  getPublicUrl: publicUrl,
};

export const r2MultipartService = {
  initiateUpload: initiateMultipartUpload,
  getPresignedUploadUrl: ({ uploadId, partNumber }: { uploadId: string; partNumber: number }) => getPresignedPartUrl(uploadId, partNumber),
  completePart: ({ uploadId, partNumber, ETag, size }: { uploadId: string; partNumber: number; ETag: string; size: number }) =>
    completeUploadPart(uploadId, partNumber, ETag, size),
  finalizeUpload: ({ uploadId }: { uploadId: string }) => finalizeMultipartUpload(uploadId),
  abortUpload: abortMultipartUpload,
  getUploadStatus,
  cleanupStaleUploads,
};

export const R2FileManager = {
  downloadFromR2,
  uploadToR2: uploadFileToR2,
  deleteTempFile,
  cleanupOldTempFiles,
};
