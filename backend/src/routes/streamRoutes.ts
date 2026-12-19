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

// Poster frame by its random public name (no auth: loaded via <img src>, which
// sends no Authorization header). Listings that checked access hand out the
// path (services/posterUrl.ts). The older address by recording id needs a
// sign-in and view access to the show (security review L6).
router.get('/poster/:key', publicFileLimiter, streamController.streamPoster.bind(streamController));
router.get('/thumbnail/:recordingId', publicFileLimiter, protect, streamController.streamThumbnail.bind(streamController));

export default router;
