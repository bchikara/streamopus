import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { agentConfirmLimiter } from '../middleware/agentLimits';
import { postConfirm, postDecline } from '../controllers/agentConfirmController';

/** "Ask Cue", the in-app agent (services/agent/): runs, their progress, and the person's approvals. */
const router = Router();

router.use(protect);
router.post('/confirmations/:id/confirm', fullAccountOnly, agentConfirmLimiter, postConfirm);
router.post('/confirmations/:id/decline', agentConfirmLimiter, postDecline);

export default router;
