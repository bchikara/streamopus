import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { createProject, deleteProject, listProjects, renameProject } from '../controllers/projectController';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { postUploadsShow } from '../controllers/toolsController';
import { getShowActivity } from '../controllers/activityController';
import { getBookends, previewBookends, putBookends } from '../controllers/bookendController';
import { bookendPreviewLimiter, bookendSaveLimiter } from '../middleware/bookendLimits';

const router = Router();

// GET /api/projects — your shows with their takes
router.get('/', protect, listProjects);

// POST /api/projects — a new show
router.post('/', protect, fullAccountOnly, createProject);

// POST /api/projects/uploads — the "Uploads" show for dropped files (made once)
router.post('/uploads', protect, fullAccountOnly, postUploadsShow);

// GET /api/projects/:id/activity — the show's history (activity log)
router.get('/:id/activity', protect, getShowActivity);

// GET|PUT /api/projects/:id/bookends — the show's intro and outro; POST .../preview — hear them on an episode
router.get('/:id/bookends', protect, getBookends);
router.put('/:id/bookends', protect, bookendSaveLimiter, putBookends);
router.post('/:id/bookends/preview', protect, bookendPreviewLimiter, previewBookends);

// PATCH /api/projects/:id — rename a show
router.patch('/:id', protect, renameProject);

// DELETE /api/projects/:id
router.delete('/:id', protect, deleteProject);

export default router;
