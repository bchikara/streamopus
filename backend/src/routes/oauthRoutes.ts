import express from 'express';
import {
  googleAuth,
  githubAuth,
  getGithubAuthUrl,
} from '../controllers/oauthController';

const router = express.Router();

// OAuth routes
router.post('/google', googleAuth);
router.post('/github', githubAuth);
router.get('/github/url', getGithubAuthUrl);

export default router;
