import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { beatIpLimiter, beatLimiter, certificateLimiter, registerEmailLimiter, registerLimiter, viewerPingLimiter, watchLimiter } from '../middleware/rateLimit';
import { pingWatchViewer } from '../controllers/viewerController';
import { deleteRegistrant, getRegistrants, getRegistrantsCsv, getWebinar, putWebinar } from '../controllers/webinarHostController';
import {
  getAttendanceCsv, getCertificates, getHostPdf, postIssue, postIssueOne, postPreview, postResend, postRevoke, putDesign,
} from '../controllers/certificateHostController';
import { getPublicPdf, getVerify, postHeartbeat } from '../controllers/certificatePublicController';
import { getPublicIcs, getPublicPage, getReplay, getWatch, getWatchIcs, postRegister, postSubscription } from '../controllers/webinarPublicController';

/** Webinar registration, reminders, watch and replay (services/webinar*.ts). */
const router = express.Router();

// PUBLIC: the registration page and the personal watch link.
router.get('/public/:publicId', watchLimiter, getPublicPage);
router.get('/public/:publicId/event.ics', watchLimiter, getPublicIcs);
router.post('/public/:publicId/register', registerLimiter, registerEmailLimiter, postRegister);
router.get('/watch/:token', watchLimiter, getWatch);
router.get('/watch/:token/event.ics', watchLimiter, getWatchIcs);
router.get('/watch/:token/replay', watchLimiter, getReplay);
router.post('/watch/:token/subscription', watchLimiter, postSubscription);
router.post('/watch/:token/heartbeat', beatIpLimiter, beatLimiter, postHeartbeat);
// Live viewer count (controllers/viewerController.ts): counts only, never credited as watch time.
router.post('/watch/:token/here', beatIpLimiter, viewerPingLimiter, pingWatchViewer);
router.get('/certificates/:code', certificateLimiter, getVerify);
router.get('/certificates/:code/pdf', certificateLimiter, getPublicPdf);

// HOST: the session's owner.
router.get('/session/:sessionId', protect, getWebinar);
router.put('/session/:sessionId', protect, putWebinar);
router.get('/session/:sessionId/registrants', protect, getRegistrants);
router.get('/session/:sessionId/registrants.csv', protect, getRegistrantsCsv);
router.delete('/session/:sessionId/registrants/:id', protect, deleteRegistrant);
router.get('/session/:sessionId/certificates', protect, getCertificates);
router.put('/session/:sessionId/certificates/design', protect, putDesign);
router.post('/session/:sessionId/certificates/preview', protect, postPreview);
router.post('/session/:sessionId/certificates/issue', protect, postIssue);
router.post('/session/:sessionId/certificates/registrant/:registrantId', protect, postIssueOne);
router.post('/session/:sessionId/certificates/:certId/resend', protect, postResend);
router.post('/session/:sessionId/certificates/:certId/revoke', protect, postRevoke);
router.get('/session/:sessionId/certificates/:certId/pdf', protect, getHostPdf);
router.get('/session/:sessionId/attendance.csv', protect, getAttendanceCsv);

export default router;
