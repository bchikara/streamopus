import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { accessRequestLimiter, commentLimiter, guestInviteLimiter } from '../middleware/rateLimit';
import {
  deleteGuest, deleteSlack, getGuests, getOpenRequests, getRequest, getShared, getSlack, postDecision, postGuest, postRequest, postSlackTest, putSlack,
} from '../controllers/accessController';

/**
 * Show guests and access requests (controllers/accessController.ts). Signed
 * in; every handler checks the caller's role over the show or workspace
 * (services/access/). Writes are rate limited per person.
 */
const router = Router();

router.get('/shared', protect, getShared);
router.get('/shows/:projectId/guests', protect, getGuests);
router.post('/shows/:projectId/guests', protect, guestInviteLimiter, postGuest);
router.delete('/shows/:projectId/guests/:guestId', protect, commentLimiter, deleteGuest);
router.post('/requests', protect, accessRequestLimiter, postRequest);
router.get('/requests', protect, getOpenRequests);
router.get('/requests/:id', protect, getRequest);
router.post('/requests/:id/decision', protect, commentLimiter, postDecision);
// Workspace Slack alerts (services/collabSlack.ts): owners and admins.
router.get('/slack/:workspaceId', protect, getSlack);
router.put('/slack/:workspaceId', protect, commentLimiter, putSlack);
router.delete('/slack/:workspaceId', protect, commentLimiter, deleteSlack);
router.post('/slack/:workspaceId/test', protect, guestInviteLimiter, postSlackTest);

export default router;
