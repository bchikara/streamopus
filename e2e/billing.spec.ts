import { test, expect, type Page } from './support/test';
import { signIn } from './support/helpers';

/**
 * Billing (Settings > Plan & billing; backend controllers/billingController.ts).
 *
 * 1. Not set up (the default without Stripe keys): the page says "Paid plans are
 *    coming soon to Cue", shows the current plan (the trial for a new account), usage and
 *    the three paid plan cards (no free card) with their buttons greyed out, and the API refuses checkout and the
 *    portal with 503 and `notSetUp`. Runs against any local stack.
 * 2. Checkout redirect: only when the backend runs with Stripe TEST keys and
 *    prices, and the test is told so with STRIPE_TEST=1. Upgrade opens
 *    checkout.stripe.com. Nothing is paid; the session simply expires.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const STRIPE_TEST = process.env.STRIPE_TEST === '1';

async function api(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

test('billing: not set up keeps everyone on their plan and says so', async ({ page }) => {
  await signIn(page);
  const summary = await api(page, 'GET', '/api/billing');
  expect(summary.status).toBe(200);
  const billing = summary.json.billing as { configured: boolean; effectivePlan: string };
  test.skip(billing.configured, 'this backend has Stripe keys: the not-set-up state does not apply');

  await page.goto('/dashboard/settings?s=plan');
  await expect(page.getByRole('heading', { name: 'Plan & billing' })).toBeVisible();
  await expect(page.getByText(/^Paid plans are coming soon to Cue\./)).toBeVisible();
  const state = await page.getByTestId('plan-state').getAttribute('data-state');
  if (state !== 'read-only') await expect(page.getByRole('meter', { name: 'Recording hours' })).toBeVisible();
  await expect(page.getByTestId('plan-cards').locator('[data-plan]')).toHaveCount(3);
  await expect(page.getByTestId('plan-cards').locator('[data-plan="free"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Manage billing' })).toHaveCount(0);
  for (const name of [/^Upgrade$/, /^Choose /, /^Switch$/]) {
    for (const b of await page.getByRole('button', { name }).all()) await expect(b).toBeDisabled();
  }
  await page.getByRole('radio', { name: /Yearly/ }).click();
  // The yearly price per month comes from plans.ts (yearlyMonthly), next to the monthly price.
  await expect(page.getByText('/ month, billed yearly').first()).toBeVisible();

  const checkout = await api(page, 'POST', '/api/billing/checkout', { plan: 'pro', interval: 'month' });
  expect(checkout.status).toBe(503);
  expect(checkout.json.notSetUp).toBe(true);
  expect(String(checkout.json.message)).toContain('Paid plans are coming soon to Cue.');
  expect((await api(page, 'POST', '/api/billing/portal')).status).toBe(503);
  expect((await api(page, 'POST', '/api/billing/checkout', { plan: 'free', interval: 'month' })).status).toBe(400);
});

test('billing: Upgrade opens Stripe Checkout (Stripe test keys only)', async ({ page }) => {
  test.skip(!STRIPE_TEST, 'set STRIPE_TEST=1 with Stripe test keys and prices on the backend');
  await signIn(page);
  const summary = await api(page, 'GET', '/api/billing');
  const billing = summary.json.billing as { configured: boolean; subscription: { status?: string } | null; offered: Record<string, string[]> };
  test.skip(!billing.configured, 'backend has no Stripe keys');
  test.skip(['active', 'trialing', 'past_due'].includes(billing.subscription?.status ?? ''), 'the test account already has a subscription (a plan change does not redirect)');

  await page.goto('/dashboard/settings?s=plan');
  await page.getByRole('radio', { name: 'Monthly' }).click();
  const button = page.getByRole('button', { name: /^(Upgrade|Choose .+)$/ }).first();
  await expect(button).toBeEnabled();
  await Promise.all([page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 }), button.click()]);
  expect(new URL(page.url()).hostname).toBe('checkout.stripe.com');
});
