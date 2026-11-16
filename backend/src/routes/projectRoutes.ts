import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { createProject, deleteProject, listProjects, renameProject } from '../controllers/projectController';

const router = Router();

// GET /api/projects — your shows with their takes
router.get('/', protect, listProjects);

// POST /api/projects — a new show
router.post('/', protect, createProject);

// PATCH /api/projects/:id — rename a show
router.patch('/:id', protect, renameProject);

// DELETE /api/projects/:id
router.delete('/:id', protect, deleteProject);

export default router;
