import express from 'express';
import { optionalAuth, protect } from '../middleware/authMiddleware';
import { dmcaLimiter, reportLimiter } from '../middleware/rateLimit';
import { getOwnerCase, postCounterNotice, postDmcaNotice, postReport } from '../controllers/trustController';

/**
 * Trust and safety, public side (/api/trust): reports from the Report link
 * (anyone, per-connection limit), DMCA notices (anyone, a few a day), and the
 * owner's own view of a notice plus their counter-notice (signed in; anyone
 * but the owner gets 404).
 */
const router = express.Router();

router.post('/reports', reportLimiter, optionalAuth, postReport);
router.post('/dmca', dmcaLimiter, postDmcaNotice);
router.get('/dmca/:id', protect, getOwnerCase);
router.post('/dmca/:id/counter', dmcaLimiter, protect, postCounterNotice);

export default router;
