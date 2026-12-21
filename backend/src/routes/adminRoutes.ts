import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { requireStaff } from '../middleware/requireStaff';
import {
  getAudit, getMe, getSearch, getUser, postPlan, postRefund, postResendVerification, postResetTwoStep, postSignOutEverywhere, postSuspend, postUnsuspend, postViewAs,
} from '../controllers/adminUserController';
import { deleteStaffWhatsNew, getStaffWhatsNew, postStaffWhatsNew } from '../controllers/prefsController';
import { whatsNewStaffLimiter } from '../middleware/prefsLimits';
import { getFunnel } from '../controllers/adminFunnelController';
import { getCase, getCases, getReport, getReports, postCaseStep, postReportAction, postReportRestore } from '../controllers/adminTrustController';

/**
 * The internal admin console and trust queue (/api/admin). Every route is
 * behind `protect` + `requireStaff`, applied once here to the whole router so
 * no route can be added without them: nobody on the staff list = 404, not
 * staff = 403, a view-as sign-in = 403.
 */
const router = express.Router();
router.use(protect, requireStaff);

router.get('/me', getMe);
router.get('/users', getSearch);
router.get('/users/:id', getUser);
router.post('/users/:id/suspend', postSuspend);
router.post('/users/:id/unsuspend', postUnsuspend);
router.post('/users/:id/resend-verification', postResendVerification);
router.post('/users/:id/sign-out-everywhere', postSignOutEverywhere);
router.post('/users/:id/reset-two-step', postResetTwoStep);
router.post('/users/:id/plan', postPlan);
router.post('/users/:id/refund', postRefund);
router.post('/users/:id/view-as', postViewAs);
router.get('/audit', getAudit);
// The trial funnel (grow-funnel-analytics): aggregates only, audited.
router.get('/funnel', getFunnel);

router.get('/reports', getReports);
router.get('/reports/:id', getReport);
router.post('/reports/:id/action', postReportAction);
router.post('/reports/:id/restore', postReportRestore);
router.get('/dmca', getCases);
router.get('/dmca/:id', getCase);
router.post('/dmca/:id/:step', postCaseStep);

// What's new entries (every add and removal audited first).
router.get('/whats-new', getStaffWhatsNew);
router.post('/whats-new', whatsNewStaffLimiter, postStaffWhatsNew);
router.delete('/whats-new/:id', whatsNewStaffLimiter, deleteStaffWhatsNew);

export default router;
