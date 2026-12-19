import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { agentActionLimiter } from '../middleware/rateLimit';
import { requireFeature } from '../middleware/planGate';
import { PAYER } from '../services/billing/payers';
import { deleteTool, getCallback, getLinearTeams, getTargets, getTools, patchTool, postConnect } from '../controllers/connectorController';

/** Meeting tools for the meeting agent (controllers/connectorController.ts, services/connectors/). */
const router = Router();

// The tool sends the browser back here; no sign-in header on that redirect (state + cookie say who it is).
router.get('/oauth/:tool/callback', getCallback);

router.use(protect);
router.get('/', getTools);
router.get('/linear/teams', agentActionLimiter, getLinearTeams);
router.get('/:tool/targets', agentActionLimiter, getTargets);
router.post('/:tool/connect', fullAccountOnly, agentActionLimiter, postConnect);
// Autopilot on is a plan feature (Pro, Business, the trial). The connection is the person's own, so their own
// account is the payer here; each run asks the meeting's payer again (services/connectors/autopilot.ts).
router.patch('/:tool', agentActionLimiter, requireFeature('autopilot', PAYER.self, (req) => (req.body as { autopilot?: unknown } | undefined)?.autopilot === true), patchTool);
router.delete('/:tool', deleteTool);

export default router;
