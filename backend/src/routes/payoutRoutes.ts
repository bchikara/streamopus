import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { getPayouts, postOnboarding } from '../controllers/paymentsController';

/** A creator's payout account for selling tickets. The Connect webhook is mounted in server.ts (raw body). */
const router = Router();

router.get('/', protect, getPayouts);
router.post('/onboarding', protect, postOnboarding);

export default router;
