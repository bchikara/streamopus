import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { agentConfirmLimiter, agentRunLimiter } from '../middleware/agentLimits';
import { requireActive } from '../middleware/planGate';
import { PAYER } from '../services/billing/payers';
import { getRunById, getRunEvents, getRuns, getUsage, postRun, postStop } from '../controllers/agentRunController';
import { postConfirm, postDecline } from '../controllers/agentConfirmController';

/** "Ask Cue", the in-app agent (services/agent/): runs, their progress, and the person's approvals. */
const router = Router();

router.use(protect);
// Runs (services/agent/runs.ts): the person's own AI allowance pays, so the read-only gate is theirs.
router.get('/usage', getUsage);
router.get('/runs', getRuns);
router.post('/runs', fullAccountOnly, requireActive('ai', PAYER.self), agentRunLimiter, postRun);
router.get('/runs/:id', getRunById);
router.post('/runs/:id/stop', postStop);
router.get('/runs/:id/events', getRunEvents);
router.post('/confirmations/:id/confirm', fullAccountOnly, agentConfirmLimiter, postConfirm);
router.post('/confirmations/:id/decline', agentConfirmLimiter, postDecline);

export default router;
