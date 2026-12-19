import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { templateShareLimiter } from '../middleware/templateLimits';
import { deleteShared, getLibrary, postShare } from '../controllers/workspaceTemplateController';

/** /api/workspace-templates: the workspace templates library (collab-templates). */
const router = Router();
router.get('/', protect, getLibrary);
router.post('/', protect, fullAccountOnly, templateShareLimiter, postShare);
router.delete('/:kind/:id', protect, templateShareLimiter, deleteShared);
export default router;
