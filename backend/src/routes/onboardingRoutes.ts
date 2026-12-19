import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { getOnboarding, updateOnboarding } from '../controllers/onboardingController';

const router = Router();

router.use(protect);
router.get('/', getOnboarding);
router.patch('/', updateOnboarding);

export default router;
