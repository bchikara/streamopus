import fs from 'fs';
import { pipeline } from 'stream/promises';
import {
  S3Client, HeadObjectCommand, PutObjectCommand, CreateMultipartUploadCommand, UploadPartCommand,
  CompleteMultipartUploadCommand, AbortMultipartUploadCommand,
} from '@aws-sdk/client-s3';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { deleteObject, getPresignedDownloadUrl } from '../r2Service';
import { cancelStream, streamService } from '../streamService';

/**
 * Storage for exports. Uploads go up in parts read from disk one at a time,
 * so a multi-gigabyte export never sits in memory; downloads are stopped
 * through the storage client's abort signal (services/streamService.ts).
 */

const s3 = new S3Client({
  region: 'auto',
  endpoint: env.R2_ENDPOINT,
  credentials: { accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY },
  forcePathStyle: true,
});
const BUCKET = env.R2_BUCKET_NAME;
const PART_BYTES = 32 * 1024 * 1024;
/** A link ffmpeg reads a source file through: long enough for the longest export. */
const INPUT_LINK_SEC = 24 * 3600;

export interface UploadOptions { signal?: AbortSignal; onProgress?: (fraction: number) => void }

/** The stored file's size, or null when it is not there. */
export async function storedSize(key: string): Promise<number | null> {
  try {
    const r = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    return r.ContentLength ?? 0;
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === 404 || (error as Error).name === 'NotFound') return null;
    throw error;
  }
}

export const inputLink = (key: string): Promise<string> => getPresignedDownloadUrl(key, INPUT_LINK_SEC);

/** Copies a stored file to `filePath`. Stopping it (the signal) cancels the storage read itself. */
export async function downloadTo(key: string, filePath: string, signal: AbortSignal): Promise<void> {
  const body = await streamService.createR2ReadStream(key);
  const stop = () => cancelStream(body);
  signal.addEventListener('abort', stop, { once: true });
  try {
    if (signal.aborted) stop();
    await pipeline(body, fs.createWriteStream(`${filePath}.part`));
    fs.renameSync(`${filePath}.part`, filePath);
  } catch (error) {
    fs.rmSync(`${filePath}.part`, { force: true });
    throw error;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

async function readPart(fd: fs.promises.FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.allocUnsafe(length);
  let read = 0;
  while (read < length) {
    const { bytesRead } = await fd.read(buffer, read, length - read, position + read);
    if (bytesRead === 0) break;
    read += bytesRead;
  }
  return buffer.subarray(0, read);
}

async function uploadParts(key: string, filePath: string, size: number, uploadId: string, opts: UploadOptions): Promise<Array<{ ETag?: string; PartNumber: number }>> {
  const parts: Array<{ ETag?: string; PartNumber: number }> = [];
  const fd = await fs.promises.open(filePath, 'r');
  try {
    for (let offset = 0, n = 1; offset < size; offset += PART_BYTES, n++) {
      const body = await readPart(fd, offset, Math.min(PART_BYTES, size - offset));
      const r = await s3.send(new UploadPartCommand({ Bucket: BUCKET, Key: key, UploadId: uploadId, PartNumber: n, Body: body, ContentLength: body.length }), { abortSignal: opts.signal });
      parts.push({ ETag: r.ETag, PartNumber: n });
      opts.onProgress?.(Math.min(1, (offset + body.length) / size));
    }
  } finally {
    await fd.close();
  }
  return parts;
}

/** Stores a local file at `key`. Large files go up in parts; a failed or stopped upload leaves nothing behind. */
export async function uploadFile(key: string, filePath: string, contentType: string, opts: UploadOptions = {}): Promise<number> {
  const size = fs.statSync(filePath).size;
  if (size <= PART_BYTES) {
    await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: await fs.promises.readFile(filePath), ContentType: contentType, ContentLength: size }), { abortSignal: opts.signal });
    opts.onProgress?.(1);
    return size;
  }
  const started = await s3.send(new CreateMultipartUploadCommand({ Bucket: BUCKET, Key: key, ContentType: contentType }));
  const uploadId = started.UploadId as string;
  try {
    const parts = await uploadParts(key, filePath, size, uploadId, opts);
    await s3.send(new CompleteMultipartUploadCommand({ Bucket: BUCKET, Key: key, UploadId: uploadId, MultipartUpload: { Parts: parts } }));
    return size;
  } catch (error) {
    await s3.send(new AbortMultipartUploadCommand({ Bucket: BUCKET, Key: key, UploadId: uploadId })).catch(() => undefined);
    throw error;
  }
}

/** Deletes stored export files. Only keys under uploads/exports/ are ever removed here. Returns how many could not be deleted. */
export async function deleteExportFiles(keys: Array<string | undefined | null>): Promise<number> {
  let failed = 0;
  for (const key of new Set(keys)) {
    if (!key || !key.startsWith('uploads/exports/')) continue;
    if (!(await deleteObject(key))) { failed++; logger.warn('Export file not deleted', { key }); }
  }
  return failed;
}
