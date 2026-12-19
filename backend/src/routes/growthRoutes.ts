import express from 'express';
import { optionalAuth, protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { editorLimiter, growthPublicLimiter } from '../middleware/rateLimit';
import { embedReadLimiter } from '../middleware/publicPageLimits';
import { getGuestPrefill, getReferrals, postVisit, putBadge } from '../controllers/growthController';
import { getEmbed, getEmbedSettings, getFrame, postViewer, putEmbedSettings, putViewer } from '../controllers/embedController';

/** Referrals, the badge and the guest pre-fill (/api/referrals; gap-growth-loops). */
export const referralRouter = express.Router();
referralRouter.post('/visit', growthPublicLimiter, optionalAuth, postVisit);
referralRouter.get('/guest-prefill', protect, editorLimiter, getGuestPrefill);
referralRouter.get('/', protect, fullAccountOnly, editorLimiter, getReferrals);
referralRouter.put('/badge', protect, fullAccountOnly, editorLimiter, putBadge);

/** The embeddable player (/api/embed; stream-embed-player-chat). */
export const embedRouter = express.Router();
embedRouter.get('/session/:sessionId', protect, editorLimiter, getEmbedSettings);
embedRouter.put('/session/:sessionId', protect, fullAccountOnly, editorLimiter, putEmbedSettings);
embedRouter.get('/:embedId/frame', embedReadLimiter, getFrame);
embedRouter.get('/:embedId', embedReadLimiter, getEmbed);
embedRouter.post('/:embedId/viewer', growthPublicLimiter, postViewer);
embedRouter.put('/:embedId/viewer', growthPublicLimiter, putViewer);
