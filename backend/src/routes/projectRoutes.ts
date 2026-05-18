import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { deleteProject } from '../controllers/projectController';

const router = Router();

// DELETE /api/projects/:id
router.delete('/:id', protect, deleteProject);

export default router;
