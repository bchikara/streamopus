import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter } from '../middleware/rateLimit';
import { getTrackPeaks } from '../controllers/trackPeaksController';
import { getCleanSound, startCleanSound } from '../controllers/cleanSoundController';

const router = express.Router();

router.get('/:id/peaks', protect, editorLimiter, getTrackPeaks);
// Sound clean-up copies for the editor's preview and exports (services/cleanSound/).
router.get('/clean-sound', protect, editorLimiter, getCleanSound);
router.post('/clean-sound', protect, editorLimiter, startCleanSound);

export default router;
