import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { agentActionLimiter } from '../middleware/rateLimit';
import { deleteTool, getCallback, getLinearTeams, getTargets, getTools, patchTool, postConnect } from '../controllers/connectorController';

/** Connected tools for the meeting agent (controllers/connectorController.ts, services/connectors/). */
const router = Router();

// The tool sends the browser back here; no sign-in header on that redirect (state + cookie say who it is).
router.get('/oauth/:tool/callback', getCallback);

router.use(protect);
router.get('/', getTools);
router.get('/linear/teams', agentActionLimiter, getLinearTeams);
router.get('/:tool/targets', agentActionLimiter, getTargets);
router.post('/:tool/connect', fullAccountOnly, agentActionLimiter, postConnect);
router.patch('/:tool', agentActionLimiter, patchTool);
router.delete('/:tool', deleteTool);

export default router;
