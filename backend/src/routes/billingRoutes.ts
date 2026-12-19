import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { getAccess, getBilling, getPlans, postCancel, postCheckout, postPortal, postReactivate } from '../controllers/billingController';
import { billingChangeLimiter } from '../middleware/rateLimit';

/** Billing routes: the plan list is public (the pricing page), everything else needs a sign-in. The Stripe webhook is mounted separately in server.ts (raw body, before the JSON parser). */
const router = Router();

router.get('/plans', getPlans);
router.get('/', protect, getBilling);
router.get('/access', protect, getAccess);
router.post('/checkout', protect, postCheckout);
router.post('/portal', protect, postPortal);
router.post('/cancel', protect, billingChangeLimiter, postCancel);
router.post('/reactivate', protect, billingChangeLimiter, postReactivate);

export default router;
