import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { heavyWorkLimiter } from '../middleware/rateLimit';
import { listVoices, listVoicesByGender, generateVoice, previewVoice } from '../controllers/voiceController';
import { fullAccountOnly } from '../middleware/fullAccountOnly';

const router = Router();

// GET /api/voices — list all voices (optionally filtered by ?gender=male|female|neutral)
router.get('/', protect, (req, res) => {
  if (req.query.gender) {
    return listVoicesByGender(req, res);
  }
  return listVoices(req, res);
});

// POST /api/voices/generate — generate AI voice from text
router.post('/generate', protect, fullAccountOnly, heavyWorkLimiter, generateVoice);

// POST /api/voices/:id/preview — generate a preview clip for a voice
router.post('/:id/preview', protect, heavyWorkLimiter, previewVoice);

export default router;
