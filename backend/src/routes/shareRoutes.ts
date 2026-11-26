import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { commentLimiter } from '../middleware/rateLimit';
import { deleteShare, getShares, patchShare, postShare } from '../controllers/shareController';

/** Review links, owner only (controllers/shareController.ts). */
const router = Router();

router.use(protect);
router.get('/', getShares);
router.post('/', fullAccountOnly, commentLimiter, postShare);
router.patch('/:id', commentLimiter, patchShare);
router.delete('/:id', commentLimiter, deleteShare);

export default router;
