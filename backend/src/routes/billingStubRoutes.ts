import express, { type Request, type Response } from 'express';
import mongoose from 'mongoose';
import { protect } from '../middleware/authMiddleware';
import User from '../models/User';
import { completeCheckout, renewIn } from '../services/billing/stub/fakeStripe';
import { appBase } from '../services/email/links';

/**
 * TEST ONLY: the fake Stripe's pages (BILLING_STUB, mounted in server.ts only
 * outside production). GET /checkout/:id is the "checkout page": opening it
 * pays and sends the browser back to Settings, like Stripe Checkout would.
 * POST /renew-soon {days} moves the signed-in person's renewal close, so the
 * renewal reminder can be tested without waiting a month.
 */
const router = express.Router();

router.get('/checkout/:id', (req: Request, res: Response) => {
  const back = completeCheckout(String(req.params.id));
  if (!back) { res.status(404).send('This test checkout is gone.'); return; }
  res.redirect(302, back.startsWith(appBase()) ? back : appBase());
});

router.post('/renew-soon', protect, async (req: Request, res: Response) => {
  const days = Number((req.body as { days?: unknown } | undefined)?.days ?? 2);
  const userId = String(req.user?.userId);
  const u = mongoose.Types.ObjectId.isValid(userId) ? await User.findById(userId).select('billing.subscriptionId').lean<{ billing?: { subscriptionId?: string } }>() : null;
  const sub = u?.billing?.subscriptionId;
  const ok = Boolean(sub) && Number.isFinite(days) && renewIn(String(sub), Math.min(400, Math.max(0.1, days)));
  res.status(ok ? 200 : 404).json({ success: ok });
});

export default router;
