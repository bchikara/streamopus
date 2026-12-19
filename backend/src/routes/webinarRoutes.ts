import { requireFeature } from '../middleware/planGate';
import { PAYER } from '../services/billing/payers';
import express from 'express';
import { optionalAuth, protect } from '../middleware/authMiddleware';
import { getAudience, postAcceptStage, postAttendeeAct, postHide } from '../controllers/audienceController';
import { watchMissLimiter } from '../middleware/scaleLimits';
import { beatIpLimiter, beatLimiter, certificateLimiter, registerEmailLimiter, registerLimiter, viewerPingLimiter, watchLimiter } from '../middleware/rateLimit';
import { pingWatchViewer } from '../controllers/viewerController';
import { deleteRegistrant, getAnalytics, getAnalyticsCsv, getRegistrants, getRegistrantsCsv, getWebinar, putWebinar } from '../controllers/webinarHostController';
import {
  getAttendanceCsv, getCertificates, getHostPdf, postIssue, postIssueOne, postPreview, postResend, postRevoke, putDesign,
} from '../controllers/certificateHostController';
import { getPublicPdf, getVerify, postHeartbeat } from '../controllers/certificatePublicController';
import { getCheckoutState, postRefund, postRefundAll } from '../controllers/paymentsController';
import { getPublicIcs, getPublicPage, getReplay, getReplayCaptions, getWaitingMusic, getWatch, getWatchIcs, postRegister, postSubscription } from '../controllers/webinarPublicController';

/** Webinar registration, reminders, watch and replay (services/webinar*.ts). */
const router = express.Router();

// PUBLIC: the registration page and the personal watch link.
// Every link route counts misses per connection first (scaleLimits.ts watchMissLimiter): the per-link limits
// below give each guessed id a fresh allowance, so they alone never slow down guessing ids.
router.get('/public/:publicId', watchMissLimiter, watchLimiter, getPublicPage);
router.get('/public/:publicId/event.ics', watchMissLimiter, watchLimiter, getPublicIcs);
router.post('/public/:publicId/register', watchMissLimiter, registerLimiter, registerEmailLimiter, postRegister);
router.post('/public/:publicId/checkout/:checkoutId', watchMissLimiter, watchLimiter, getCheckoutState);
router.get('/watch/:token', watchMissLimiter, watchLimiter, getWatch);
router.get('/watch/:token/event.ics', watchMissLimiter, watchLimiter, getWatchIcs);
router.get('/watch/:token/replay', watchMissLimiter, watchLimiter, getReplay);
router.get('/watch/:token/captions.vtt', watchMissLimiter, watchLimiter, getReplayCaptions);
router.get('/watch/:token/music', watchMissLimiter, watchLimiter, getWaitingMusic);
router.post('/watch/:token/subscription', watchMissLimiter, watchLimiter, postSubscription);
// The view-only audience: accept the host's invite to the stage (seated as a named guest).
router.post('/watch/:token/stage', watchMissLimiter, watchLimiter, optionalAuth, postAcceptStage);
router.post('/watch/:token/heartbeat', watchMissLimiter, beatIpLimiter, beatLimiter, postHeartbeat);
// Live viewer count (controllers/viewerController.ts): counts only, never credited as watch time.
router.post('/watch/:token/here', watchMissLimiter, beatIpLimiter, viewerPingLimiter, pingWatchViewer);
router.get('/certificates/:code', certificateLimiter, getVerify);
router.get('/certificates/:code/pdf', certificateLimiter, getPublicPdf);

// HOST: the session's owner.
router.get('/session/:sessionId', protect, getWebinar);
router.put('/session/:sessionId', protect, requireFeature('webinars', PAYER.sessionIdParam), putWebinar);
router.get('/session/:sessionId/registrants', protect, getRegistrants);
router.get('/session/:sessionId/registrants.csv', protect, getRegistrantsCsv);
router.get('/session/:sessionId/analytics', protect, getAnalytics);
router.get('/session/:sessionId/analytics.csv', protect, getAnalyticsCsv);
router.delete('/session/:sessionId/registrants/:id', protect, deleteRegistrant);
router.post('/session/:sessionId/registrants/:id/refund', protect, postRefund);
router.post('/session/:sessionId/refunds', protect, postRefundAll);
router.get('/session/:sessionId/certificates', protect, getCertificates);
router.put('/session/:sessionId/certificates/design', protect, putDesign);
router.post('/session/:sessionId/certificates/preview', protect, postPreview);
router.post('/session/:sessionId/certificates/issue', protect, postIssue);
router.post('/session/:sessionId/certificates/registrant/:registrantId', protect, postIssueOne);
router.post('/session/:sessionId/certificates/:certId/resend', protect, postResend);
router.post('/session/:sessionId/certificates/:certId/revoke', protect, postRevoke);
router.get('/session/:sessionId/certificates/:certId/pdf', protect, getHostPdf);
router.get('/session/:sessionId/attendance.csv', protect, getAttendanceCsv);

// CREW (host and producers): the studio's Audience panel (controllers/audienceController.ts).
router.get('/session/:sessionId/audience', protect, getAudience);
router.post('/session/:sessionId/audience/messages/:messageId/hide', protect, postHide);
router.post('/session/:sessionId/audience/attendees/:registrantId/:act', protect, postAttendeeAct);

export default router;
