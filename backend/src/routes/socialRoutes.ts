import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { heavyWorkLimiter } from '../middleware/rateLimit';
import {
  connectAccount, deleteAccount, deletePost, getAccounts, getCompose, getCreatorInfo, getPlatforms, getPost, getPosts,
  oauthCallback, patchPost, postPosts, postRetry,
} from '../controllers/socialController';

/** Publishing to YouTube, TikTok, Instagram and Facebook (controllers/socialController.ts, services/social/). */
const router = Router();

// The platform sends the browser back here; no sign-in header on that redirect (state + cookie say who it is).
router.get('/oauth/:platform/callback', oauthCallback);

router.use(protect);
router.get('/platforms', getPlatforms);
router.get('/accounts', getAccounts);
router.post('/accounts/:platform/connect', fullAccountOnly, heavyWorkLimiter, connectAccount);
router.delete('/accounts/:id', deleteAccount);
router.get('/accounts/:id/creator-info', getCreatorInfo);
router.get('/compose', getCompose);
router.get('/posts', getPosts);
router.post('/posts', fullAccountOnly, heavyWorkLimiter, postPosts);
router.get('/posts/:id', getPost);
router.patch('/posts/:id', patchPost);
router.delete('/posts/:id', deletePost);
router.post('/posts/:id/retry', heavyWorkLimiter, postRetry);

export default router;
