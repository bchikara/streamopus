import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter } from '../middleware/rateLimit';
import { createEditTemplate, deleteEditTemplate, listEditTemplates, updateEditTemplate } from '../controllers/editTemplateController';

/** /api/edit-templates: the signed-in person's edit templates (the look of an edit, for a show or for every show). */
const router = Router();
router.use(protect, editorLimiter);
router.get('/', listEditTemplates);
router.post('/', createEditTemplate);
router.patch('/:id', updateEditTemplate);
router.delete('/:id', deleteEditTemplate);
export default router;
