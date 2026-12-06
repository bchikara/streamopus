import express, { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { voiceConsentIpLimiter, voiceCreateLimiter } from '../middleware/aiTrustLimits';
import { CONSENT_AUDIO_MAX_BYTES } from '../utils/voiceConsentRules';
import { deleteVoiceClone, getConsentAsk, getConsentState, getVoiceClones, postConsent, postVoiceClone } from '../controllers/voiceCloneController';

/** Voice clones (signed in, full accounts) and the public consent link (controllers/voiceCloneController.ts). */
const router = Router();
router.use(protect, fullAccountOnly);
router.get('/', getVoiceClones);
router.post('/', voiceCreateLimiter, postVoiceClone);
router.get('/:id/consent', getConsentState);
router.delete('/:id', deleteVoiceClone);

export const voiceConsentRouter = Router();
voiceConsentRouter.use(voiceConsentIpLimiter);
voiceConsentRouter.get('/:token', getConsentAsk);
voiceConsentRouter.post('/:token', express.raw({ type: 'audio/*', limit: CONSENT_AUDIO_MAX_BYTES }), postConsent);

export default router;
