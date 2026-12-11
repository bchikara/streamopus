import express, { type Request, type Response } from 'express';
import { completeConnectCheckout, endPeriod, renewMemberIn } from '../services/payments/stub/fakeConnect';
import { appBase } from '../services/email/links';

/**
 * TEST ONLY: the fake Stripe Connect's pages (PAYMENTS_STUB, mounted in
 * server.ts only outside production). GET /onboard sends the creator back as
 * Stripe's hosted onboarding would; GET /checkout/:id pays (tips, tickets,
 * memberships) and returns to the success page; POST /end-period {email}
 * ends a member's paid month (deleted when cancelled, renewed otherwise);
 * POST /renew-in {email, days} moves a member's renewal close.
 */
const router = express.Router();

router.get('/onboard', (req: Request, res: Response) => {
  const back = typeof req.query.back === 'string' ? req.query.back : '';
  res.redirect(302, back.startsWith(appBase()) ? back : appBase());
});

router.get('/checkout/:id', (req: Request, res: Response) => {
  const back = completeConnectCheckout(String(req.params.id));
  if (!back) { res.status(404).send('This test checkout is gone.'); return; }
  res.redirect(302, back);
});

router.post('/end-period', (req: Request, res: Response) => {
  const email = (req.body as { email?: unknown } | undefined)?.email;
  res.status(typeof email === 'string' && endPeriod(email) ? 200 : 404).json({ success: true });
});

router.post('/renew-in', (req: Request, res: Response) => {
  const b = (req.body ?? {}) as { email?: unknown; days?: unknown };
  const days = Number(b.days ?? 2);
  const ok = typeof b.email === 'string' && Number.isFinite(days) && renewMemberIn(b.email, Math.min(60, Math.max(0.1, days)));
  res.status(ok ? 200 : 404).json({ success: ok });
});

export default router;
