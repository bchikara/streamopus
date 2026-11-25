import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { registerEmailLimiter, registerLimiter, watchLimiter } from '../middleware/rateLimit';
import { deleteRegistrant, getRegistrants, getRegistrantsCsv, getWebinar, putWebinar } from '../controllers/webinarHostController';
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

// HOST: the session's owner.
router.get('/session/:sessionId', protect, getWebinar);
router.put('/session/:sessionId', protect, putWebinar);
router.get('/session/:sessionId/registrants', protect, getRegistrants);
router.get('/session/:sessionId/registrants.csv', protect, getRegistrantsCsv);
router.delete('/session/:sessionId/registrants/:id', protect, deleteRegistrant);

export default router;
