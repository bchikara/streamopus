import express from 'express';
import {
  googleAuth,
  googleCodeAuth,
  getGoogleAuthUrl,
  googleNonce,
  githubAuth,
  getGithubAuthUrl,
  oauthProviders,
} from '../controllers/oauthController';
import { signinIpLimiter } from '../middleware/rateLimit';

const router = express.Router();

// OAuth routes
router.get('/providers', oauthProviders);
router.get('/google/nonce', googleNonce);
router.post('/google', signinIpLimiter, googleAuth);
router.get('/google/url', getGoogleAuthUrl);
router.post('/google/code', signinIpLimiter, googleCodeAuth);
router.post('/github', signinIpLimiter, githubAuth);
router.get('/github/url', getGithubAuthUrl);

export default router;
