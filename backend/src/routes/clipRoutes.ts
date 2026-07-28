import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import {
  listClips,
  detectClipsForRecording,
  updateClip,
} from '../controllers/clipController';

const router = Router();

// GET /api/clips?recordingId=&status=&limit= — clips for the signed-in user
router.get('/', protect, listClips);

// POST /api/clips/detect — (re)run detection for a recording
router.post('/detect', protect, detectClipsForRecording);

// PATCH /api/clips/:id — rename, or keep vs. discard
router.patch('/:id', protect, updateClip);

export default router;
