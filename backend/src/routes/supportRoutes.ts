import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { supportMessageLimiter, supportTeamLimiter, supportThreadLimiter } from '../middleware/rateLimit';
import {
  addSupportMessage, createSupportThread, getSupportThread, listThreads, requireSupportKey, teamGetThread, teamReply,
} from '../controllers/supportController';

const router = Router();

// The Cue team (no admin page yet): shared key in X-Support-Key, off without SUPPORT_REPLY_KEY.
router.get('/internal/threads/:id', supportTeamLimiter, requireSupportKey, teamGetThread);
router.post('/internal/threads/:id/replies', supportTeamLimiter, requireSupportKey, teamReply);

router.get('/threads', protect, listThreads);
router.post('/threads', protect, supportThreadLimiter, createSupportThread);
router.get('/threads/:id', protect, getSupportThread);
router.post('/threads/:id/messages', protect, supportMessageLimiter, addSupportMessage);

export default router;
