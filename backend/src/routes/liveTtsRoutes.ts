import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { liveTtsBurstLimiter, liveTtsHourLimiter, liveTtsSessionLimiter } from '../middleware/liveTtsLimits';
import { runsThisSession, speakOnStream } from '../controllers/liveTtsController';

/** Live TTS in the studio (services/liveTts.ts). */
const router = Router();

// POST /api/live-tts/:sessionId {text, voiceId} -> the spoken line (audio)
router.post('/:sessionId', protect, fullAccountOnly, runsThisSession, liveTtsBurstLimiter, liveTtsHourLimiter, liveTtsSessionLimiter, speakOnStream);

export default router;
