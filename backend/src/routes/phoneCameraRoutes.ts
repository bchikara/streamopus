import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { phoneCameraClaimLimiter, phoneCameraLinkLimiter, phoneCameraPhoneLimiter } from '../middleware/phoneCameraLimits';
import { claim, createCamera, mineStatus, phoneState, phoneToken, sessionPhones, turnOff } from '../controllers/phoneCameraController';

/** "Use your phone as a camera" (services/phoneCamera.ts). The phone's own calls carry X-Camera-Key, never a sign-in. */
const router = Router();

router.post('/claim', phoneCameraClaimLimiter, claim);
router.get('/phone/state', phoneCameraPhoneLimiter, phoneState);
router.post('/phone/token', phoneCameraPhoneLimiter, phoneToken);
router.post('/', protect, phoneCameraLinkLimiter, createCamera);
router.get('/mine', protect, mineStatus);
router.get('/session/:sessionId', protect, sessionPhones);
router.delete('/:id', protect, turnOff);

export default router;
