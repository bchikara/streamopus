import { Request, Response } from 'express';
import { storageService, FileInfo } from './storageService';
import { Recording } from '../models/Project';

export interface RangeHeader {
  start: number;
  end: number;
}

export interface StreamOptions {
  userId: string;
  trackId: string;
  range?: string;
}

export interface RecordingVideoStreamOptions {
  userId: string;
  recordingId: string;
  range?: string;
}

/**
 * Streaming Service - Handles chunked file streaming with range requests
 * Isolated for easy extraction to microservice if needed
 */
export class StreamService {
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
   */
  async validateAccess(userId: string, trackId: string): Promise<{ authorized: boolean; filePath?: string }> {
    try {
      console.log('🔍 Validating access for:', { userId, trackId });

      // Find recording that contains this track
      const recording = await Recording.findOne({
        'tracks.id': trackId
      }).populate('projectId');

      console.log('📝 Recording found:', recording ? {
        id: recording._id,
        name: recording.name,
        tracks: recording.tracks.map((t: any) => ({ id: t.id, url: t.url, type: t.type }))
      } : 'null');

      if (!recording) {
        console.log('❌ No recording found with trackId:', trackId);
        return { authorized: false };
      }

      // Check if user owns the project
      const project = recording.projectId as any;
      if (!project || project.userId.toString() !== userId) {
        console.log('❌ User does not own project:', { projectUserId: project?.userId, userId });
        return { authorized: false };
      }

      // Get track file path
      const track = recording.tracks.find((t: any) => t.id === trackId);
      if (!track || !track.url) {
        console.log('❌ Track not found or has no URL:', { track });
        return { authorized: false };
      }

      console.log('✅ Access granted. File path:', track.url);

      return {
        authorized: true,
        filePath: track.url
      };
    } catch (error) {
      console.error('Error validating access:', error);
      return { authorized: false };
    }
  }

  /**
   * Stream file with range support
   * Supports both full file and chunked streaming
   */
  async streamFile(req: Request, res: Response, options: StreamOptions): Promise<void> {
    const { userId, trackId, range } = options;

    // 1. Validate access
    const { authorized, filePath } = await this.validateAccess(userId, trackId);

    if (!authorized || !filePath) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    // 2. Get file info
    const fileInfo: FileInfo = await storageService.getFileInfo(filePath);

    if (!fileInfo.exists) {
      res.status(404).json({ error: 'File not found' });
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
   * Handle HTTP range request for chunked streaming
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
    res.setHeader('Cache-Control', 'public, max-age=3600'); // Cache for 1 hour

    // Stream the chunk
    const stream = storageService.createReadStream(filePath, start, end);

    stream.on('error', (error) => {
      console.error('Stream error:', error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Error streaming file' });
      }
    });

    stream.pipe(res);
  }

  /**
   * Handle full file request (no range)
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
    res.setHeader('Cache-Control', 'public, max-age=3600');

    const stream = storageService.createReadStream(filePath);

    stream.on('error', (error) => {
      console.error('Stream error:', error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Error streaming file' });
      }
    });

    stream.pipe(res);
  }

  /**
   * Validate user access to recording's video file
   */
  async validateRecordingVideoAccess(userId: string, recordingId: string): Promise<{ authorized: boolean; filePath?: string }> {
    try {
      console.log('🔍 Validating video access for:', { userId, recordingId });

      // Find recording by ID
      const recording = await Recording.findById(recordingId).populate('projectId');

      if (!recording) {
        console.log('❌ No recording found with ID:', recordingId);
        return { authorized: false };
      }

      // Check if user owns the project
      const project = recording.projectId as any;
      if (!project || project.userId.toString() !== userId) {
        console.log('❌ User does not own project:', { projectUserId: project?.userId, userId });
        return { authorized: false };
      }

      // Get video file path
      if (!recording.videoUrl) {
        console.log('❌ Recording has no video URL');
        return { authorized: false };
      }

      console.log('✅ Video access granted. File path:', recording.videoUrl);

      return {
        authorized: true,
        filePath: recording.videoUrl
      };
    } catch (error) {
      console.error('Error validating video access:', error);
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
   * Get file metadata without streaming
   * Useful for getting duration, size, etc.
   */
  async getFileMetadata(userId: string, trackId: string): Promise<FileInfo | null> {
    const { authorized, filePath } = await this.validateAccess(userId, trackId);

    if (!authorized || !filePath) {
      return null;
    }

    return storageService.getFileInfo(filePath);
  }
}

// Export singleton instance
export const streamService = new StreamService();
