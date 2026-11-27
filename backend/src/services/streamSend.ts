import { S3Client } from '@aws-sdk/client-s3';
import type { Response } from 'express';
import type { Readable } from 'stream';
import { logger } from '../utils/logger';

/**
 * The storage client media streaming reads with, and sending a stream to a
 * response so it is cancelled when the viewer leaves (split out of
 * streamService.ts unchanged).
 */

// Initialize S3 client for R2
export const s3Client = new S3Client({
  region: 'us-east-1',
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  },
  forcePathStyle: true,
  // Fail instead of waiting forever: an unreachable or stalled storage call must not hold a request open.
  requestHandler: { connectionTimeout: 5000, requestTimeout: 30_000 },
});

/** How to cancel a storage download: set by createR2ReadStream, used by sendStream. */
export const cancels = new WeakMap<Readable, AbortController>();

/**
 * Pipe a file or storage stream to the response, and cancel the source when
 * the viewer goes away first. Browsers abort media requests all the time (a
 * seek, a pause, leaving the page). Without this the storage download stayed
 * open with nobody reading it, holding one of the storage client's 50
 * connections for good; after 50 of them every video and thumbnail hung, and
 * pages waiting on thumbnails hung with them.
 *
 * A storage download has to be cancelled through its abort signal: destroying
 * the body alone does not give the connection back to the client's pool
 * (measured with @aws-sdk/client-s3 3.929: 50 destroyed downloads and the
 * 51st request never starts; aborted ones free their slot).
 */
export function sendStream(source: Readable, res: Response): void {
  const cancel = () => {
    if (source.readableEnded) return;
    cancels.get(source)?.abort();
    if (!source.destroyed) source.destroy();
  };
  // The viewer can be gone before the download even exists (an editor preview seeks many times a second):
  // 'close' has already fired then and would never cancel it.
  if (res.destroyed || res.writableEnded || res.req?.destroyed) { source.on('error', () => undefined); cancel(); return; }
  res.on('close', cancel);
  source.on('error', (error) => {
    if (res.destroyed || (error as Error).name === 'AbortError') return; // the viewer left; nothing to report
    logger.error('Media stream failed', error as Error);
    if (!res.headersSent) res.status(500).json({ error: 'Could not read the file' });
    else res.destroy();
  });
  source.pipe(res);
}

/** Stop a storage download made by createR2ReadStream that is not being sent to a response (same rule as sendStream: by abort signal). */
export function cancelStream(source: Readable): void {
  cancels.get(source)?.abort();
  if (!source.destroyed) source.destroy();
}

export const BUCKET_NAME = process.env.R2_BUCKET_NAME || 'opus';
