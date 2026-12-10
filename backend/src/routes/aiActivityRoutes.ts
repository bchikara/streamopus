import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { aiUndoLimiter } from '../middleware/aiTrustLimits';
import { getAiActivity, postAiUndo } from '../controllers/aiActivityController';

/** Settings > AI activity: every AI action in the workspace, with undo (controllers/aiActivityController.ts). */
const router = Router();
router.use(protect);
router.get('/', getAiActivity);
router.post('/undo', fullAccountOnly, aiUndoLimiter, postAiUndo);

export default router;
