import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { liveActionLimiter } from '../middleware/liveInsightLimits';
import { getSessionEngagement, listEngagementSessions } from '../controllers/engagementController';

/** Per-session engagement reports (controllers/engagementController.ts). */
const router = express.Router();

router.get('/sessions', protect, liveActionLimiter, listEngagementSessions);
router.get('/sessions/:id', protect, liveActionLimiter, getSessionEngagement);

export default router;
