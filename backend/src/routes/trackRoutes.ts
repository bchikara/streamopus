import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter } from '../middleware/rateLimit';
import { getTrackPeaks } from '../controllers/trackPeaksController';

const router = express.Router();

router.get('/:id/peaks', protect, editorLimiter, getTrackPeaks);

export default router;
