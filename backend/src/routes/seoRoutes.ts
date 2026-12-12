import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { seoFixLimiter, seoScoreLimiter } from '../middleware/analyticsLimits';
import { postSeoFix, postSeoScore } from '../controllers/seoSentimentController';

/** Post copy checks per platform and "Fix it" for the composer (controllers/seoSentimentController.ts, utils/seoRules.ts, services/seo/). */
const router = Router();

router.use(protect, fullAccountOnly);
router.post('/score', seoScoreLimiter, postSeoScore);
router.post('/fix', seoFixLimiter, postSeoFix);

export default router;
