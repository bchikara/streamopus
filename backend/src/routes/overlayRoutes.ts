import express from 'express';
import { overlayLimiter } from '../middleware/rateLimit';
import { readOverlay } from '../controllers/overlayController';

/** Public, read-only: an overlay link page (OBS browser source) reads its setup's graphics with the secret. */
const router = express.Router();

router.get('/:token', overlayLimiter, readOverlay);

export default router;
