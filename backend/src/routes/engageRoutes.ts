import { requireActive, requireFeature } from '../middleware/planGate';
import { PAYER } from '../services/billing/payers';
import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { engageLimiter, heavyWorkLimiter } from '../middleware/rateLimit';
import {
  getComment, getComments, getLog, getStatus, patchAccountSettings, patchDraft, postCheckNow, postEscalate, postHide,
  postRedraft, postReopen, postResolve, postSend, postSendMany, postUnhide,
} from '../controllers/engageController';
import { getSentiment, postSentimentRead } from '../controllers/seoSentimentController';
import { sentimentAiLimiter } from '../middleware/analyticsLimits';
import { internalIdempotency } from '../middleware/idempotency';
import { engageGroupLimiter } from '../middleware/agentJobLimits';

/** The Engager: comments on published posts, drafted replies, autopilot (controllers/engageController.ts, services/engage/). */
const router = Router();

router.use(protect, fullAccountOnly);
router.get('/status', getStatus);
router.get('/comments', getComments);
router.get('/log', getLog);
router.get('/comments/:id', getComment);
router.patch('/comments/:id/draft', patchDraft);
router.post('/comments/:id/draft', requireActive('ai', PAYER.commentParam), heavyWorkLimiter, internalIdempotency(), postRedraft);
router.post('/comments/:id/send', requireActive('publish', PAYER.commentParam), engageLimiter, postSend);
// A group of replies approved at once (Ask Cue): the one-reply path per comment, 15 groups of up to 20 an hour (= engageLimiter's 300).
router.post('/replies/send', requireActive('publish', PAYER.targetWorkspace), engageGroupLimiter, internalIdempotency(), postSendMany);
router.post('/comments/:id/hide', engageLimiter, postHide);
router.post('/comments/:id/unhide', postUnhide);
router.post('/comments/:id/escalate', engageLimiter, postEscalate);
router.post('/comments/:id/done', postResolve);
router.post('/comments/:id/reopen', postReopen);
router.patch('/accounts/:id/settings', requireFeature('autopilot', PAYER.socialAccountParam, (req) => (req.body as { autopilot?: { on?: unknown } } | undefined)?.autopilot?.on === true), patchAccountSettings);
// Comment mood per post and per show, and the open questions (services/engage/sentiment.ts).
router.get('/sentiment', getSentiment);
router.post('/sentiment/read', requireActive('ai', PAYER.targetWorkspace), sentimentAiLimiter, postSentimentRead);
router.post('/accounts/:id/check', engageLimiter, postCheckNow);

export default router;
