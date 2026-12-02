import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { getAvatarVideos, getAvatars, postAvatar, postAvatarVideo, removeAvatarModel } from '../controllers/aiAvatarController';

/** AI avatars (controllers/aiAvatarController.ts). Full accounts only: a name-only guest cannot make an avatar. */
const router = Router();

router.use(protect, fullAccountOnly);
router.get('/', getAvatars);
router.post('/', postAvatar);
router.get('/videos', getAvatarVideos);
router.post('/videos', postAvatarVideo);
router.delete('/:id', removeAvatarModel);

export default router;
