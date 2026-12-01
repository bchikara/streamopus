import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { alertHookLimiter, heavyWorkLimiter } from '../middleware/rateLimit';
import {
  connectTwitch, deleteSource, getSources, kofiWebhook, linkYouTubeSource, patchSource, putToken, twitchCallback,
} from '../controllers/alertSourcesController';

/** Stream alert sources (controllers/alertSourcesController.ts, services/alerts/sources/). */
const router = Router();

// No sign-in: Twitch's redirect back (state + cookie say who it is) and Ko-fi's webhook (verification token).
router.get('/oauth/twitch/callback', twitchCallback);
router.post('/hooks/kofi/:hookId', alertHookLimiter, kofiWebhook);

router.use(protect);
router.get('/', getSources);
router.post('/twitch/connect', fullAccountOnly, heavyWorkLimiter, connectTwitch);
router.post('/youtube/link', fullAccountOnly, linkYouTubeSource);
router.put('/:platform/token', fullAccountOnly, heavyWorkLimiter, putToken);
router.patch('/:platform', patchSource);
router.delete('/:platform', deleteSource);

export default router;
