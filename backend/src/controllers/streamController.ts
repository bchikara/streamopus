import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { streamService } from '../services/streamService';
import { logger } from '../utils/logger';
import { Recording } from '../models/Project';
import { canInProject } from '../services/workspaceAccess';
import { POSTER_KEY } from '../services/posterUrl';

/**
 * Streaming Controller - Handles HTTP requests for file streaming
 * All authentication is done via middleware before reaching here
 */
export class StreamController {
  /**
   * Stream a track (audio/video) with range support
   * GET /api/stream/track/:trackId
   *
   * Requires authentication middleware to set req.user
   */
  async streamTrack(req: Request, res: Response): Promise<void> {
    try {
      const { trackId } = req.params;
      const rangeHeader = req.headers.range;
      // User ID should be set by auth middleware
      const userId = req.user?.userId;

      if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      if (!trackId) {
        res.status(400).json({ error: 'Track ID is required' });
        return;
      }

      // Stream the file with range support
      await streamService.streamFile(req, res, {
        userId,
        trackId,
        range: rangeHeader
      });
    } catch (error) {
      logger.error('Error in streamTrack', error as Error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error' });
      }
    }
  }

  /**
   * Get file metadata without streaming
   * GET /api/stream/track/:trackId/metadata
   *
   * Useful for getting file size, duration, etc.
   */
  async getTrackMetadata(req: Request, res: Response): Promise<void> {
    try {
      const { trackId } = req.params;
      const userId = req.user?.userId;

      if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      if (!trackId) {
        res.status(400).json({ error: 'Track ID is required' });
        return;
      }

      const metadata = await streamService.getFileMetadata(userId, trackId);

      if (!metadata) {
        res.status(403).json({ error: 'Access denied or file not found' });
        return;
      }

      res.json({
        size: metadata.size,
        mimeType: metadata.mimeType,
        exists: metadata.exists
      });
    } catch (error) {
      logger.error('Error in getTrackMetadata', error as Error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }

  /**
   * Stream a recording's video file with range support
   * GET /api/stream/recording/:recordingId/video
   *
   * Requires authentication middleware to set req.user
   */
  async streamRecordingVideo(req: Request, res: Response): Promise<void> {
    try {
      const { recordingId } = req.params;
      const rangeHeader = req.headers.range;

      // User ID should be set by auth middleware
      const userId = req.user?.userId;

      if (!userId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      if (!recordingId) {
        res.status(400).json({ error: 'Recording ID is required' });
        return;
      }

      // Stream the video file with range support
      await streamService.streamRecordingVideo(req, res, {
        userId,
        recordingId,
        range: rangeHeader
      });
    } catch (error) {
      logger.error('Error in streamRecordingVideo', error as Error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error' });
      }
    }
  }

  /**
   * A take's poster frame by its random public name (services/posterUrl.ts).
   * GET /api/stream/poster/:key
   */
  async streamPoster(req: Request, res: Response): Promise<void> {
    try {
      const key = String(req.params.key ?? '');
      if (!POSTER_KEY.test(key)) { res.status(404).json({ error: 'No thumbnail' }); return; }
      const served = await streamService.streamThumbnail({ posterKey: key }, res);
      if (!served && !res.headersSent) res.status(404).json({ error: 'No thumbnail' });
    } catch (error) {
      logger.error('Error in streamPoster', error as Error);
      if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
    }
  }

  /**
   * The older address by recording id: now only for someone who may view the
   * show (security review L6); anyone else gets 404, as for a missing frame.
   * GET /api/stream/thumbnail/:recordingId
   */
  async streamThumbnail(req: Request, res: Response): Promise<void> {
    try {
      const { recordingId } = req.params;
      const userId = req.user?.userId;
      const none = () => { if (!res.headersSent) res.status(404).json({ error: 'No thumbnail' }); };
      // A malformed id is a missing thumbnail, not a server error (CastError).
      if (!userId || !recordingId || !mongoose.Types.ObjectId.isValid(recordingId)) return none();
      const rec = await Recording.findById(recordingId).select('projectId').lean<{ projectId?: mongoose.Types.ObjectId }>();
      if (!rec || !(await canInProject(userId, rec.projectId, 'view'))) return none();
      if (!(await streamService.streamThumbnail({ _id: recordingId }, res, 'private, max-age=300'))) none();
    } catch (error) {
      logger.error('Error in streamThumbnail', error as Error);
      if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
    }
  }

  /**
   * Health check endpoint
   * GET /api/stream/health
   */
  health(req: Request, res: Response): void {
    res.json({
      status: 'ok',
      service: 'streaming',
      timestamp: new Date().toISOString()
    });
  }
}

// Export singleton instance
export const streamController = new StreamController();
