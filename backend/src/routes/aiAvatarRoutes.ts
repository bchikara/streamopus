import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { avatarCreateLimiter, avatarVideoLimiter } from '../middleware/rateLimit';
import { getAvatarVideos, getAvatars, postAvatar, postAvatarVideo, removeAvatarModel } from '../controllers/aiAvatarController';

/**
 * AI avatars (controllers/aiAvatarController.ts). Full accounts only: a
 * name-only guest cannot make an avatar. Both POSTs spend at the provider,
 * so each has a per-person rate limit on top of the plan gate.
 */
const router = Router();

router.use(protect, fullAccountOnly);
router.get('/', getAvatars);
router.post('/', avatarCreateLimiter, postAvatar);
router.get('/videos', getAvatarVideos);
router.post('/videos', avatarVideoLimiter, postAvatarVideo);
router.delete('/:id', removeAvatarModel);

export default router;
