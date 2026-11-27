import { Request, Response } from 'express';
import { storageService } from './storageService';
import { Recording } from '../models/Project';
import { Track } from '../models/Track';
import { CleanSound } from '../models/CleanSound';
import { isCurrent } from './cleanSound/chain';
import { storedSteady } from './footage/store';
import type { FootageKind } from '../models/FootageJob';
import { S3Client, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import fs from 'fs';
import path from 'path';
import { logger } from '../utils/logger';
import { isPathInside } from '../utils/pathInside';
import type {
  FileInfo,
  RangeHeader,
  StreamOptions,
  RecordingVideoStreamOptions,
} from '../types/services';
import { canOnDoc } from './workspaceAccess';

export type { RangeHeader, StreamOptions, RecordingVideoStreamOptions } from '../types/services';

// Loose shapes for .lean()/populated docs spanning the Track collection and
// embedded Recording tracks — these two sources differ, and embedded tracks are
// mutated in place (s3Key/format derived from url) before access checks.
interface AccessTrack {
  _id?: unknown;
  id?: string;
  url?: string;
  s3Key?: string;
  format?: string;
  type?: string;
  recordingId?: unknown;
  proxy?: { status?: string; key?: string };
}
interface AccessRecording {
  tracks?: AccessTrack[];
  projectId?: { userId?: { toString(): string }; workspaceId?: unknown } | null;
  videoUrl?: string;
}

// Initialize S3 client for R2
const s3Client = new S3Client({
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
const cancels = new WeakMap<Readable, AbortController>();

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

const BUCKET_NAME = process.env.R2_BUCKET_NAME || 'opus';

/**
 * Streaming Service - Handles chunked file streaming with range requests
 * Isolated for easy extraction to microservice if needed
 */
export const EXTENSIONS: Record<string, string> = {
  'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/wav': 'wav', 'audio/mpeg': 'mp3', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/flac': 'flac',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
};
const extensionFor = (mimeType: string): string => EXTENSIONS[mimeType.split(';')[0]] ?? 'bin';

class StreamService {
  private readonly DEFAULT_CHUNK_SIZE = 1024 * 1024; // 1MB chunks

  /**
   * Parse Range header from HTTP request
   * Example: "bytes=0-1023" -> { start: 0, end: 1023 }
   */
  parseRange(rangeHeader: string, fileSize: number): RangeHeader | null {
    const parts = rangeHeader.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;

    if (isNaN(start) || isNaN(end) || start > end || end >= fileSize) {
      return null;
    }

    return { start, end };
  }

  /**
   * Validate user access to track
   * Check if user owns the project containing this recording/track
   * Handles both Track collection documents and embedded Recording tracks
   */
  async validateAccess(userId: string, trackId: string): Promise<{
    authorized: boolean;
    track?: AccessTrack;
    s3Key?: string;
  }> {
    try {
      logger.debug('Validating track access', { userId, trackId });

      // Try finding track in Track collection first (studio recordings)
      let track: AccessTrack | null = null;
      let recording: AccessRecording | null = null;

      try {
        track = await Track.findById(trackId).lean();
      } catch (error) {
        // If trackId is not a valid ObjectId (e.g., UUID from R2 uploads), skip this step
        if ((error as Error).name === 'CastError') {
          logger.debug('TrackId is not ObjectId format (likely UUID), skipping Track collection search');
        } else {
          throw error; // Re-throw if it's not a cast error
        }
      }

      if (track) {
        logger.debug('Track found in Track collection', { id: track._id, s3Key: track.s3Key });

        // Find recording to get project info
        recording = await Recording.findById(track.recordingId).populate('projectId') as AccessRecording | null;
      } else {
        // Track not found in Track collection
        // Try finding embedded track in Recording documents (R2 uploads)
        logger.debug('Track not in Track collection, searching Recording tracks...');

        recording = await Recording.findOne({ 'tracks.id': trackId }).populate('projectId').lean() as AccessRecording | null;

        if (recording) {
          // Find the embedded track
          track = recording.tracks?.find((t: AccessTrack) => t.id === trackId) ?? null;

          if (track) {
            logger.debug('Track found embedded in Recording', { id: track.id, url: track.url });

            // For embedded tracks, the 'url' field is the R2 key
            track.s3Key = track.url;
            track.format = track.url?.split('.').pop() || 'mov';
          }
        }
      }

      if (!track || !recording) {
        logger.debug('No track found', { trackId });
        return { authorized: false };
      }

      // Anyone in the show's workspace may play it (services/workspaceAccess.ts).
      const project = recording.projectId;
      if (!project || !(await canOnDoc(userId, project, 'view'))) {
        logger.debug('User does not own project', { projectUserId: project?.userId, userId });
        return { authorized: false };
      }

      logger.debug('Track access granted', { s3Key: track.s3Key });

      return {
        authorized: true,
        track,
        s3Key: track.s3Key,
      };
    } catch (error) {
      logger.error('Error validating access:', error as Error);
      return { authorized: false };
    }
  }

  /**
   * Get file info from R2
   */
  async getR2FileInfo(s3Key: string): Promise<FileInfo> {
    try {
      const command = new HeadObjectCommand({
        Bucket: BUCKET_NAME,
        Key: s3Key,
      });

      const response = await s3Client.send(command);

      return {
        size: response.ContentLength || 0,
        mimeType: response.ContentType || 'application/octet-stream',
        exists: true,
      };
    } catch (error) {
      logger.error('Error getting R2 file info:', error as Error);
      return {
        size: 0,
        mimeType: 'application/octet-stream',
        exists: false,
      };
    }
  }

  /**
   * Create read stream from R2 with range support
   */
  async createR2ReadStream(s3Key: string, start?: number, end?: number): Promise<Readable> {
    const command = new GetObjectCommand({
      Bucket: BUCKET_NAME,
      Key: s3Key,
      Range: start !== undefined && end !== undefined ? `bytes=${start}-${end}` : undefined,
    });

    const cancel = new AbortController();
    const response = await s3Client.send(command, { abortSignal: cancel.signal });

    if (!response.Body) {
      throw new Error('No response body from R2');
    }

    const body = response.Body as Readable;
    cancels.set(body, cancel);
    return body;
  }

  /** One stored file by key, with range support, for callers that already checked access (a clip playing into a live show). */
  async sendStoredFile(res: Response, key: string, range: string | undefined, mimeType: string): Promise<void> {
    await this.sendKey(res, key, range, mimeType);
  }

  /** Sends one stored file, with range support (the clean copies, services/cleanSound/). */
  private async sendKey(res: Response, key: string, range: string | undefined, mimeType: string): Promise<void> {
    const info = await this.getR2FileInfo(key);
    if (!info.exists) { res.status(404).json({ error: 'File not found' }); return; }
    if (range) await this.handleR2RangeRequest(res, key, range, info, mimeType);
    else await this.handleR2FullFileRequest(res, key, info, mimeType);
  }

  /**
   * Stream file with range support from R2
   * Supports both full file and chunked streaming
   */
  async streamFile(req: Request, res: Response, options: StreamOptions): Promise<void> {
    const { userId, trackId, range } = options;

    // 1. Validate access
    const access = await this.validateAccess(userId, trackId);
    const { authorized, track } = access;
    // ?v=preview: the browser copy of an added file when it has one (services/media/prepare.ts); otherwise the original.
    const preview = req.query.v === 'preview' && track?.proxy?.status === 'ready' && track.proxy.key ? track.proxy : null;
    const s3Key = preview?.key ?? access.s3Key;

    if (!authorized || !s3Key || !track) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    // ?v=clean-light|clean-strong|clean-a<amount>|clean-s<amount> (studio sound): the cleaned voice (services/cleanSound/), never the original in its place.
    const cleanWanted = /^clean-(light|strong|[as]\d{2,3})$/.exec(String(req.query.v ?? ''));
    if (cleanWanted) {
      const row = await CleanSound.findOne({ trackId, strength: cleanWanted[1] }).select('status engine sourceKey key previewKey').lean<{ status: string; engine: string; sourceKey: string; key?: string; previewKey?: string }>();
      if (!row?.previewKey || !isCurrent(row, String(access.s3Key))) { res.status(404).json({ error: 'No clean copy yet' }); return; }
      await this.sendKey(res, row.previewKey, range, 'audio/mp4');
      return;
    }

    // ?v=steady-light|steady-strong: the steadied picture (services/footage/), never the original in its place.
    const steadyWanted = /^steady-(light|strong)$/.exec(String(req.query.v ?? ''));
    if (steadyWanted) {
      const key = await storedSteady(trackId, String(access.s3Key), steadyWanted[0] as FootageKind);
      if (!key) { res.status(404).json({ error: 'No steady copy yet' }); return; }
      await this.sendKey(res, key, range, 'video/mp4');
      return;
    }

    const mimeType = preview ? (track.type === 'audio' ? 'audio/mp4' : 'video/mp4') : this.getMimeTypeFromTrack(track);
    // ?download=<name>: saved under a readable name with the right extension (the page is on another origin, so <a download> alone is ignored).
    const downloadAs = typeof req.query.download === 'string' ? req.query.download.replace(/[^\w .()-]/g, '').trim().slice(0, 120) : '';
    if (downloadAs) res.setHeader('Content-Disposition', `attachment; filename="${downloadAs}.${extensionFor(mimeType)}"`);

    // 2. Get file info from R2
    const fileInfo: FileInfo = await this.getR2FileInfo(s3Key);

    if (fileInfo.exists) {
      // 3a. Stream from R2 (chunked recordings, extracted audio, multipart uploads)
      if (range) {
        await this.handleR2RangeRequest(res, s3Key, range, fileInfo, mimeType);
      } else {
        await this.handleR2FullFileRequest(res, s3Key, fileInfo, mimeType);
      }
      return;
    }

    // 3b. Local-disk fallback — REST uploads (and FFmpeg-extracted audio) land
    // under uploads/ on disk and are not necessarily mirrored to R2.
    const localPath = this.resolveLocalPath(s3Key);
    if (localPath) {
      this.streamLocalFile(res, localPath, range, mimeType);
      return;
    }

    logger.warn('Track file not found in R2 or on disk', { s3Key });
    res.status(404).json({ error: 'File not found' });
  }

  /** Resolve an s3Key to an existing local file under uploads/, or null. */
  resolveLocalPath(s3Key: string): string | null {
    const uploadsRoot = path.join(process.cwd(), 'uploads');
    const candidates = [
      path.join(process.cwd(), s3Key),                                  // s3Key already includes uploads/
      path.join(uploadsRoot, s3Key),                                    // uploads/ + s3Key
      path.join(uploadsRoot, s3Key.replace(/^uploads\//, '')),          // strip duplicate uploads/
    ];
    for (const p of candidates) {
      // Guard against path traversal: must stay within uploads/
      const resolved = path.resolve(p);
      if (isPathInside(uploadsRoot, resolved) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return resolved;
      }
    }
    return null;
  }

  /** Stream a local file with HTTP range support (mirrors the R2 range path). */
  private streamLocalFile(res: Response, filePath: string, rangeHeader: string | undefined, mimeType: string): void {
    const size = fs.statSync(filePath).size;
    if (rangeHeader) {
      const range = this.parseRange(rangeHeader, size);
      if (!range) { res.status(416).send('Range Not Satisfiable'); return; }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Length', range.end - range.start + 1);
      res.setHeader('Content-Type', mimeType);
      sendStream(fs.createReadStream(filePath, { start: range.start, end: range.end }), res);
    } else {
      res.status(200);
      res.setHeader('Content-Length', size);
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Accept-Ranges', 'bytes');
      sendStream(fs.createReadStream(filePath), res);
    }
  }

  /**
   * Get MIME type from Track document
   */
  private getMimeTypeFromTrack(track: { format?: string; type?: string }): string {
    const format = track.format?.toLowerCase();
    const type = track.type;
    // Studio takes store the real type (audio/webm, audio/mp4, audio/wav): serve it as it is.
    if (format && /^(audio|video|image)\/[\w.+-]+$/.test(format)) return format;

    const mimeTypes: Record<string, string> = {
      // Audio
      'mp3': 'audio/mpeg',
      'wav': 'audio/wav',
      'm4a': 'audio/mp4',
      'aac': 'audio/aac',
      'ogg': 'audio/ogg',
      'flac': 'audio/flac',
      // Video
      'mp4': 'video/mp4',
      'mov': 'video/quicktime',
      'webm': 'video/webm',
    };

    return (format && mimeTypes[format]) || (type === 'video' ? 'video/mp4' : 'audio/mpeg');
  }

  /**
   * Handle HTTP range request for chunked streaming from R2
   */
  private async handleR2RangeRequest(
    res: Response,
    s3Key: string,
    rangeHeader: string,
    fileInfo: FileInfo,
    mimeType: string
  ): Promise<void> {
    const range = this.parseRange(rangeHeader, fileInfo.size);

    if (!range) {
      res.status(416).send('Range Not Satisfiable');
      return;
    }

    const { start, end } = range;
    const chunkSize = end - start + 1;

    // Set headers for partial content
    res.status(206); // 206 Partial Content
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileInfo.size}`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', chunkSize);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600'); // Cache for 1 hour
    // Note: CORS headers set by global middleware - don't override here

    try {
      // Stream the chunk from R2
      const stream = await this.createR2ReadStream(s3Key, start, end);

      sendStream(stream, res);
    } catch (error) {
      logger.error('Error creating R2 stream:', error as Error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Error streaming from R2' });
      }
    }
  }

  /**
   * Handle HTTP range request for chunked streaming from local files (legacy)
   */
  private async handleRangeRequest(
    res: Response,
    filePath: string,
    rangeHeader: string,
    fileInfo: FileInfo
  ): Promise<void> {
    const range = this.parseRange(rangeHeader, fileInfo.size);

    if (!range) {
      res.status(416).send('Range Not Satisfiable');
      return;
    }

    const { start, end } = range;
    const chunkSize = end - start + 1;

    // Set headers for partial content
    res.status(206); // 206 Partial Content
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileInfo.size}`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', chunkSize);
    res.setHeader('Content-Type', fileInfo.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600'); // Cache for 1 hour

    // Stream the chunk
    const stream = storageService.createReadStream(filePath, start, end);

    sendStream(stream, res);
  }

  /**
   * Handle full file request from R2 (no range)
   */
  private async handleR2FullFileRequest(
    res: Response,
    s3Key: string,
    fileInfo: FileInfo,
    mimeType: string
  ): Promise<void> {
    res.status(200);
    res.setHeader('Content-Length', fileInfo.size);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Accept-Ranges', 'bytes'); // Tell browser range requests are supported
    res.setHeader('Cache-Control', 'private, max-age=3600');
    // Note: CORS headers set by global middleware - don't override here

    try {
      const stream = await this.createR2ReadStream(s3Key);

      sendStream(stream, res);
    } catch (error) {
      logger.error('Error creating R2 stream:', error as Error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Error streaming from R2' });
      }
    }
  }

  /**
   * Handle full file request from local files (no range) - legacy
   */
  private async handleFullFileRequest(
    res: Response,
    filePath: string,
    fileInfo: FileInfo
  ): Promise<void> {
    res.status(200);
    res.setHeader('Content-Length', fileInfo.size);
    res.setHeader('Content-Type', fileInfo.mimeType);
    res.setHeader('Accept-Ranges', 'bytes'); // Tell browser range requests are supported
    res.setHeader('Cache-Control', 'private, max-age=3600');

    const stream = storageService.createReadStream(filePath);

    sendStream(stream, res);
  }

  /**
   * Validate user access to recording's video file
   */
  async validateRecordingVideoAccess(userId: string, recordingId: string): Promise<{ authorized: boolean; filePath?: string }> {
    try {
      logger.debug('Validating recording video access', { userId, recordingId });

      // Find recording by ID
      const recording = await Recording.findById(recordingId).populate('projectId');

      if (!recording) {
        logger.debug('No recording found', { recordingId });
        return { authorized: false };
      }

      // Anyone in the show's workspace may play it (services/workspaceAccess.ts).
      const project = recording.projectId as unknown as { userId?: { toString(): string }; workspaceId?: unknown } | null;
      if (!project || !(await canOnDoc(userId, project, 'view'))) {
        logger.debug('User does not own project', { projectUserId: project?.userId, userId });
        return { authorized: false };
      }

      // Get video file path
      if (!recording.videoUrl) {
        logger.debug('Recording has no video URL');
        return { authorized: false };
      }

      logger.debug('Recording video access granted', { videoUrl: recording.videoUrl });

      return {
        authorized: true,
        filePath: recording.videoUrl
      };
    } catch (error) {
      logger.error('Error validating video access:', error as Error);
      return { authorized: false };
    }
  }

  /**
   * Stream recording's video file with range support
   */
  async streamRecordingVideo(req: Request, res: Response, options: RecordingVideoStreamOptions): Promise<void> {
    const { userId, recordingId, range } = options;

    // 1. Validate access
    const { authorized, filePath } = await this.validateRecordingVideoAccess(userId, recordingId);

    if (!authorized || !filePath) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    // 2. Get file info
    const fileInfo: FileInfo = await storageService.getFileInfo(filePath);

    if (!fileInfo.exists) {
      res.status(404).json({ error: 'Video file not found' });
      return;
    }

    // 3. Handle range requests (chunked streaming)
    if (range) {
      await this.handleRangeRequest(res, filePath, range, fileInfo);
    } else {
      // Full file request (fallback for older browsers)
      await this.handleFullFileRequest(res, filePath, fileInfo);
    }
  }

  /**
   * Get file metadata without streaming from R2
   * Useful for getting duration, size, etc.
   */
  async getFileMetadata(userId: string, trackId: string): Promise<FileInfo | null> {
    const { authorized, s3Key } = await this.validateAccess(userId, trackId);

    if (!authorized || !s3Key) {
      return null;
    }

    return this.getR2FileInfo(s3Key);
  }

  /**
   * Stream a recording's poster-frame thumbnail (JPG) from R2 (bucket is not
   * public). Returns false if the recording has no thumbnail so the caller can
   * 404 and the frontend falls back to a generated cover.
   */
  async streamThumbnail(recordingId: string, res: Response): Promise<boolean> {
    const recording = await Recording.findById(recordingId).select('thumbnail').lean();
    const key = (recording as { thumbnail?: string } | null)?.thumbnail;
    if (!key) return false;

    // R2 first, then local-disk fallback (mirrors streamFile).
    const info = await this.getR2FileInfo(key);
    if (info.exists) {
      const stream = await this.createR2ReadStream(key);
      res.status(200);
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      sendStream(stream, res);
      return true;
    }
    return false;
  }
}

// Export singleton instance
export const streamService = new StreamService();
