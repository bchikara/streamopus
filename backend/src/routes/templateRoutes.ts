import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { createTemplate, deleteTemplate, listTemplates } from '../controllers/templateController';
import { fullAccountOnly } from '../middleware/fullAccountOnly';

const router = Router();
router.get('/', protect, listTemplates);
router.post('/', protect, fullAccountOnly, createTemplate);
router.delete('/:id', protect, deleteTemplate);
export default router;
