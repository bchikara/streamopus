import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { createProject, deleteProject, renameProject } from '../controllers/projectController';

const router = Router();

// POST /api/projects — a new show
router.post('/', protect, createProject);

// PATCH /api/projects/:id — rename a show
router.patch('/:id', protect, renameProject);

// DELETE /api/projects/:id
router.delete('/:id', protect, deleteProject);

export default router;
