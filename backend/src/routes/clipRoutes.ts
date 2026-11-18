import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { heavyWorkLimiter } from '../middleware/rateLimit';
import {
  listClips,
  detectClipsForRecording,
  updateClip,
  renderClipById,
  getClipDownloadUrl,
} from '../controllers/clipController';
import { adjustClip, getClip, getClipReview, resetClipAdjust, setCropForRecording } from '../controllers/clipAdjustController';

const router = Router();

// GET /api/clips?recordingId=&status=&limit= — clips for the signed-in user
router.get('/', protect, listClips);

// POST /api/clips/detect — (re)run detection for a recording
router.post('/detect', protect, heavyWorkLimiter, detectClipsForRecording);

// PATCH /api/clips/:id — rename, or keep vs. discard
router.patch('/:id', protect, updateClip);

// POST /api/clips/crop — one crop position for every clip of a recording
router.post('/crop', protect, setCropForRecording);

// GET /api/clips/:id — one clip (polled while it renders)
router.get('/:id', protect, getClip);

// GET /api/clips/:id/review — the track to preview, the words around the clip, the limits
router.get('/:id/review', protect, getClipReview);

// PATCH /api/clips/:id/adjust — save the person's start, end and crop position
router.patch('/:id/adjust', protect, adjustClip);

// DELETE /api/clips/:id/adjust — back to the suggestion
router.delete('/:id/adjust', protect, resetClipAdjust);

// POST /api/clips/:id/render — cut the kept clip to a real 9:16 file
router.post('/:id/render', protect, heavyWorkLimiter, renderClipById);

// GET /api/clips/:id/download — short-lived signed URL for a rendered clip
router.get('/:id/download', protect, getClipDownloadUrl);

export default router;
