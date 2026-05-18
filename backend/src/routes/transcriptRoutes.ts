import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { saveTranslation } from '../controllers/transcriptController';

const router = Router();

// POST /api/transcripts/:id/translations — save a translation for a transcript
router.post('/:id/translations', protect, saveTranslation);

export default router;
