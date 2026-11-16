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

const router = Router();

// GET /api/clips?recordingId=&status=&limit= — clips for the signed-in user
router.get('/', protect, listClips);

// POST /api/clips/detect — (re)run detection for a recording
router.post('/detect', protect, heavyWorkLimiter, detectClipsForRecording);

// PATCH /api/clips/:id — rename, or keep vs. discard
router.patch('/:id', protect, updateClip);

// POST /api/clips/:id/render — cut the kept clip to a real 9:16 file
router.post('/:id/render', protect, heavyWorkLimiter, renderClipById);

// GET /api/clips/:id/download — short-lived signed URL for a rendered clip
router.get('/:id/download', protect, getClipDownloadUrl);

export default router;
