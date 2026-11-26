import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { createProject, deleteProject, listProjects, renameProject } from '../controllers/projectController';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { getShowActivity } from '../controllers/activityController';

const router = Router();

// GET /api/projects — your shows with their takes
router.get('/', protect, listProjects);

// POST /api/projects — a new show
router.post('/', protect, fullAccountOnly, createProject);

// GET /api/projects/:id/activity — the show's history (activity log)
router.get('/:id/activity', protect, getShowActivity);

// PATCH /api/projects/:id — rename a show
router.patch('/:id', protect, renameProject);

// DELETE /api/projects/:id
router.delete('/:id', protect, deleteProject);

export default router;
