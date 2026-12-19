import { Router } from 'express';
import { crmEnv } from '../config/crmEnv';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { agentActionLimiter } from '../middleware/rateLimit';
import {
  deleteVendor, getCallback, getLists, getVendors, getWebinarCrm, postConnect, postKey, postResend, postRetry, putWebinarCrm,
} from '../controllers/crmController';
import { stubAuthorize, stubFault, stubReset, stubStateRoute } from '../controllers/crmStubController';

/** Webinar CRM sync (controllers/crmController.ts, services/crm/). Shares the connected-tools rate limit. */
const router = Router();

// The vendor sends the browser back here; no sign-in header on that redirect (state + cookie say who it is).
router.get('/oauth/:vendor/callback', getCallback);

// TEST ONLY: the fake CRMs (CRM_STUB, never in production).
if (crmEnv.CRM_STUB) {
  router.get('/stub/authorize/:vendor', stubAuthorize);
  router.get('/stub/state', stubStateRoute);
  router.post('/stub/fault', stubFault);
  router.post('/stub/reset', stubReset);
}

router.use(protect);
router.get('/', getVendors);
router.get('/session/:sessionId', getWebinarCrm);
router.put('/session/:sessionId', agentActionLimiter, putWebinarCrm);
router.post('/session/:sessionId/retry', agentActionLimiter, postRetry);
router.post('/session/:sessionId/resend', agentActionLimiter, postResend);
router.post('/:vendor/connect', fullAccountOnly, agentActionLimiter, postConnect);
router.post('/:vendor/key', fullAccountOnly, agentActionLimiter, postKey);
router.get('/:vendor/lists', agentActionLimiter, getLists);
router.delete('/:vendor', deleteVendor);

export default router;
