import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { commentLimiter } from '../middleware/rateLimit';
import { deleteShare, getShareActivity, getShares, patchShare, postShare, postShareVersion } from '../controllers/shareController';

/** Review links, owner only (controllers/shareController.ts); "Add to this link" also for members who may share from the show. */
const router = Router();

router.use(protect);
router.get('/', getShares);
router.post('/', fullAccountOnly, commentLimiter, postShare);
router.get('/:id/activity', getShareActivity);
router.post('/:id/versions', fullAccountOnly, commentLimiter, postShareVersion);
router.patch('/:id', commentLimiter, patchShare);
router.delete('/:id', commentLimiter, deleteShare);

export default router;
