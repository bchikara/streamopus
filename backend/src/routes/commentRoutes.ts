import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { commentLimiter } from '../middleware/rateLimit';
import { listComments, patchComment, postComment, removeComment } from '../controllers/commentController';

/** The owner's review comments on their take or edit (controllers/commentController.ts). */
const router = Router();

router.use(protect);
router.get('/', listComments);
router.post('/', commentLimiter, postComment);
router.patch('/:id', commentLimiter, patchComment);
router.delete('/:id', commentLimiter, removeComment);

export default router;
