import express from 'express';
import { emailLinkLimiter } from '../middleware/rateLimit';
import { getEmailPreview, getEmailPreviewIndex, getUnsubscribe, postEmailEvent, postUnsubscribe } from '../controllers/emailController';

/** /api/email: one-click unsubscribe and the provider's bounce/complaint webhook (controllers/emailController.ts). */
const router = express.Router();

router.get('/unsubscribe/:token', emailLinkLimiter, getUnsubscribe);
router.post('/unsubscribe/:token', emailLinkLimiter, postUnsubscribe);
router.post('/events', postEmailEvent);

export default router;

/** /api/dev: every email with sample data. Mounted only outside production (server.ts). */
export const emailPreviewRouter = express.Router();

emailPreviewRouter.get('/emails', getEmailPreviewIndex);
emailPreviewRouter.get('/emails/:kind', getEmailPreview);
