import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { analyticsLimiter } from '../middleware/rateLimit';
import { getPreference, postEvent, putPreference } from '../controllers/analyticsController';

const router = Router();

router.use(protect);
router.get('/preference', getPreference);
router.put('/preference', putPreference);
router.post('/events', analyticsLimiter, postEvent);

export default router;
