import { internalIdempotency } from '../middleware/idempotency';
import { requireActive, requireFeature } from '../middleware/planGate';
import { PAYER } from '../services/billing/payers';
import { Router } from 'express';
import { env } from '../config/env';
import { stubAuthorize, stubBroadcasts, stubCaptionList, stubFault, stubMetaFollowers } from '../controllers/socialStubController';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { heavyWorkLimiter } from '../middleware/rateLimit';
import { dripLimiter } from '../middleware/streamLimits';
import { deleteDrip, getDrips, patchDrip, postDrip, postDripPlan } from '../controllers/dripController';
import { postScheduleLimiter } from '../middleware/scaleLimits';
import {
  connectAccount, deleteAccount, deletePost, getDisconnectImpact, getAccounts, getCompose, getCreatorInfo, getHealth, getPlatforms, getPost, getPosts,
  getBestTimes, getPostingSchedule, getSources, oauthCallback, patchPost, postPosts, postRetry, putPostingSchedule,
} from '../controllers/socialController';
import { getTwitchCategories, postLiveEnd, postLivePrepare } from '../controllers/socialLiveController';
import {
  getPublisher, getPublisherDrafts, getPublisherLog, patchPublisherDraft, postApproveDraft, postPublisherPause, postPublisherRun, postRejectDraft,
  putPublisher, putPublisherAccount,
} from '../controllers/publisherController';
import { deleteCompetitor, getAudience, getCompetitors, postCompetitor } from '../controllers/audienceInsightsController';
import { competitorAddLimiter } from '../middleware/analyticsLimits';
import { getInsights, getPerformance, getPerformanceCsv, getPostInsights, getRecordingInsights, getScoringInsights } from '../controllers/socialInsightsController';

/** Connected accounts: publishing to YouTube, TikTok, Instagram, Facebook, LinkedIn and X, going live by signing in (YouTube, Twitch) (controllers/socialController.ts, socialLiveController.ts, services/social/). */
/** Optional Idempotency-Key on the writes the Ask Cue agent makes (middleware/idempotency.ts): a retried step never posts twice. */
const router = Router();

// The platform sends the browser back here; no sign-in header on that redirect (state + cookie say who it is).
router.get('/oauth/:platform/callback', oauthCallback);
// TEST ONLY: the fake platforms (SOCIAL_STUB, never in production): their sign-in page sends the browser back to the callback above.
if (env.SOCIAL_STUB) router.get('/stub/authorize/:platform', stubAuthorize);

router.use(protect);
router.get('/platforms', getPlatforms);
router.get('/accounts', getAccounts);
router.get('/health', getHealth);
if (env.SOCIAL_STUB) router.all('/stub/fault', stubFault);
if (env.SOCIAL_STUB) router.get('/stub/broadcasts', stubBroadcasts);
if (env.SOCIAL_STUB) router.get('/stub/captions', stubCaptionList);
if (env.SOCIAL_STUB) router.post('/stub/meta-followers', stubMetaFollowers);
router.post('/accounts/:platform/connect', fullAccountOnly, heavyWorkLimiter, connectAccount);
router.delete('/accounts/:id', deleteAccount);
router.get('/accounts/:id/disconnect-impact', getDisconnectImpact);
router.get('/accounts/:id/creator-info', getCreatorInfo);
router.get('/accounts/:id/twitch-categories', getTwitchCategories);
router.post('/live/prepare', requireActive('live', PAYER.sessionBody), heavyWorkLimiter, postLivePrepare);
router.post('/live/end', postLiveEnd);
router.get('/compose', getCompose);
router.get('/sources', getSources);
router.get('/schedule', getPostingSchedule);
router.get('/best-times', getBestTimes);
// Publish > Audience: who watches, and followed channels next to the workspace's own (services/social/audience/, competitors/).
router.get('/audience', getAudience);
router.get('/competitors', getCompetitors);
router.post('/competitors', fullAccountOnly, competitorAddLimiter, postCompetitor);
router.delete('/competitors/:id', deleteCompetitor);
router.put('/schedule', putPostingSchedule);
router.get('/posts', getPosts);
// Its own, higher limit: scheduling a week of clips in one sitting (middleware/scaleLimits.ts).
router.post('/posts', fullAccountOnly, requireActive('publish', PAYER.targetWorkspace), postScheduleLimiter, internalIdempotency(), postPosts);
router.get('/posts/:id', getPost);
router.patch('/posts/:id', patchPost);
router.delete('/posts/:id', deletePost);
router.post('/posts/:id/retry', requireActive('publish', PAYER.postParam), heavyWorkLimiter, postRetry);
// Drips: a set of clips spread over the posting times, planned first, then scheduled, moved or cancelled as one (social-crosspost-drip).
router.get('/drips', getDrips);
router.post('/drips/plan', requireActive('ai', PAYER.targetWorkspace), dripLimiter, postDripPlan);
router.post('/drips', fullAccountOnly, requireActive('publish', PAYER.targetWorkspace), dripLimiter, postDrip);
router.patch('/drips/:id', dripLimiter, patchDrip);
router.delete('/drips/:id', dripLimiter, deleteDrip);
// The Publisher worker (controllers/publisherController.ts): settings, Pause all, approval list, decision log.
router.get('/publisher', getPublisher);
router.put('/publisher', putPublisher);
router.put('/publisher/accounts/:id', requireFeature('autopilot', PAYER.socialAccountParam, (req) => (req.body as { mode?: unknown } | undefined)?.mode === 'auto'), putPublisherAccount);
router.post('/publisher/pause', postPublisherPause);
router.post('/publisher/run', fullAccountOnly, requireActive('publish', PAYER.targetWorkspace), heavyWorkLimiter, postPublisherRun);
router.get('/publisher/drafts', getPublisherDrafts);
router.patch('/publisher/drafts/:id', patchPublisherDraft);
router.post('/publisher/drafts/:id/approve', fullAccountOnly, requireActive('publish', PAYER.draftParam), heavyWorkLimiter, internalIdempotency(), postApproveDraft);
router.post('/publisher/drafts/:id/reject', postRejectDraft);
router.get('/publisher/log', getPublisherLog);
// Results of published posts (controllers/socialInsightsController.ts).
router.get('/insights', getInsights);
router.get('/performance', getPerformance);
router.get('/performance.csv', getPerformanceCsv);
router.get('/insights/scoring', getScoringInsights);
router.get('/insights/posts/:id', getPostInsights);
router.get('/insights/recordings/:id', getRecordingInsights);

export default router;
