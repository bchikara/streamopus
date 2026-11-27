import { Router } from 'express';
import { streamController } from '../controllers/streamController';
import { protect } from '../middleware/authMiddleware';
import { publicFileLimiter } from '../middleware/rateLimit';

const router = Router();

/**
 * Streaming Routes
 * All routes require authentication
 */

// Health check (no auth required)
router.get('/health', streamController.health.bind(streamController));

// Stream track with range support (requires auth)
router.get('/track/:trackId', protect, streamController.streamTrack.bind(streamController));

// Get track metadata (requires auth)
router.get('/track/:trackId/metadata', protect, streamController.getTrackMetadata.bind(streamController));

// Stream recording's video file with range support (requires auth)
router.get('/recording/:recordingId/video', protect, streamController.streamRecordingVideo.bind(streamController));

// Recording poster-frame thumbnail (no auth: loaded via <img src> which can't
// send an Authorization header; recordingId is an opaque ObjectId).
router.get('/thumbnail/:recordingId', publicFileLimiter, streamController.streamThumbnail.bind(streamController));

export default router;
