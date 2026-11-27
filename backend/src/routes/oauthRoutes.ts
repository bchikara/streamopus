import express from 'express';
import {
  googleAuth,
  githubAuth,
  getGithubAuthUrl,
} from '../controllers/oauthController';
import { signinIpLimiter } from '../middleware/rateLimit';

const router = express.Router();

// OAuth routes
router.post('/google', signinIpLimiter, googleAuth);
router.post('/github', signinIpLimiter, githubAuth);
router.get('/github/url', getGithubAuthUrl);

export default router;
