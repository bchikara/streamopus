import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter } from '../middleware/rateLimit';
import { getTrackPeaks } from '../controllers/trackPeaksController';
import { getCleanSound, startCleanSound } from '../controllers/cleanSoundController';
import { getFootage, getSubject, startFootage } from '../controllers/footageController';

const router = express.Router();

router.get('/:id/peaks', protect, editorLimiter, getTrackPeaks);
// Sound clean-up copies for the editor's preview and exports (services/cleanSound/).
router.get('/clean-sound', protect, editorLimiter, getCleanSound);
router.post('/clean-sound', protect, editorLimiter, startCleanSound);
// Steady picture and Keep in frame (services/footage/).
router.get('/footage', protect, editorLimiter, getFootage);
router.post('/footage', protect, editorLimiter, startFootage);
router.get('/:id/subject', protect, editorLimiter, getSubject);

export default router;
