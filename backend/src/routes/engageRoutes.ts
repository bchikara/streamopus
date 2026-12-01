import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { engageLimiter, heavyWorkLimiter } from '../middleware/rateLimit';
import {
  getComment, getComments, getLog, getStatus, patchAccountSettings, patchDraft, postCheckNow, postEscalate, postHide,
  postRedraft, postReopen, postResolve, postSend, postUnhide,
} from '../controllers/engageController';

/** The Engager: comments on published posts, drafted replies, autopilot (controllers/engageController.ts, services/engage/). */
const router = Router();

router.use(protect, fullAccountOnly);
router.get('/status', getStatus);
router.get('/comments', getComments);
router.get('/log', getLog);
router.get('/comments/:id', getComment);
router.patch('/comments/:id/draft', patchDraft);
router.post('/comments/:id/draft', heavyWorkLimiter, postRedraft);
router.post('/comments/:id/send', engageLimiter, postSend);
router.post('/comments/:id/hide', engageLimiter, postHide);
router.post('/comments/:id/unhide', postUnhide);
router.post('/comments/:id/escalate', engageLimiter, postEscalate);
router.post('/comments/:id/done', postResolve);
router.post('/comments/:id/reopen', postReopen);
router.patch('/accounts/:id/settings', patchAccountSettings);
router.post('/accounts/:id/check', engageLimiter, postCheckNow);

export default router;
