import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { getBilling, postCheckout, postPortal } from '../controllers/billingController';

/** Signed-in billing routes. The Stripe webhook is mounted separately in server.ts (raw body, before the JSON parser). */
const router = Router();

router.get('/', protect, getBilling);
router.post('/checkout', protect, postCheckout);
router.post('/portal', protect, postPortal);

export default router;
