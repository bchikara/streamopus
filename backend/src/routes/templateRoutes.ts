import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { createTemplate, deleteTemplate, listTemplates } from '../controllers/templateController';

const router = Router();
router.get('/', protect, listTemplates);
router.post('/', protect, createTemplate);
router.delete('/:id', protect, deleteTemplate);
export default router;
