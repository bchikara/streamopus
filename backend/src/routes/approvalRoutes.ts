import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { commentLimiter } from '../middleware/rateLimit';
import { getApproval, postApproval, postDecision, postReopen, postWithdraw } from '../controllers/approvalController';

/** Approvals of an export or a take (controllers/approvalController.ts). Signed in; access checked per show. */
const router = Router();

router.get('/:kind/:id', protect, getApproval);
router.post('/:kind/:id', protect, commentLimiter, postApproval);
router.post('/:kind/:id/decision', protect, commentLimiter, postDecision);
router.post('/:kind/:id/withdraw', protect, commentLimiter, postWithdraw);
router.post('/:kind/:id/reopen', protect, commentLimiter, postReopen);

export default router;
