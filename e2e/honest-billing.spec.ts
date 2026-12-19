import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, SIGNED_OUT, mongo } from './support/helpers';

/**
 * Honest billing and lifecycle email (backend services/billing/, services/lifecycle/):
 *  1. the pricing page shows exactly what GET /api/billing/plans (config/plans.ts) says:
 *     the three paid plans (no free card), the trial as the call to action;
 *  2. a plan is cancelled from Settings at the end of the period, with one confirmation email;
 *  3. it is reactivated with one click (one email);
 *  4. the renewal reminder lands in the outbox once, with the amount;
 *  5. a lifecycle email is sent once and not repeated by later passes.
 *
 * 2-4 need the backend with BILLING_STUB=1 (the in-process fake Stripe; never in
 * production) and EMAIL_MODE=outbox, the outbox at E2E_OUTBOX_DIR. They are
 * skipped against a backend with real Stripe keys or none. Run on an isolated
 * stack: the test account gets a subscription and its sign-up date is moved.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');

interface Mail { to: string; kind?: string; subject: string; text?: string }

function outbox(kind: string): Mail[] {
  if (!fs.existsSync(OUTBOX)) return [];
  return fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as Mail)
    .filter((m) => m.to.toLowerCase() === E2E.email.toLowerCase() && m.kind === kind);
}

async function api(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

interface PlanRow { id: string; name: string; price: number; yearlyMonthly: number; aiHours: number; streamHours: number; storageGb: number }

test.describe.configure({ mode: 'serial' });

test('pricing page shows the plans the server applies', async ({ page: signedIn, browser }) => {
  // A visitor (signed out) is offered the trial; someone signed in chooses a plan (lib/billing/pricingView.ts).
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const page = await ctx.newPage();
  await page.goto('/pricing');
  const plans = await api(page, 'GET', '/api/billing/plans');
  expect(plans.status).toBe(200);
  const rows = plans.json.plans as PlanRow[];
  const trialDays = Number(plans.json.trialDays);
  expect(rows.map((p) => p.id)).toEqual(['creator', 'pro', 'business']);
  await expect(page.locator('[data-plan="free"]')).toHaveCount(0);
  for (const p of rows) {
    const card = page.locator(`[data-plan="${p.id}"]`);
    await expect(card.getByTestId('plan-price')).toHaveText(`$${p.price}`);
    await expect(card).toContainText(`${p.aiHours} recording hour`);
    await expect(card).toContainText(`${p.streamHours} live hour`);
    await expect(card).toContainText('No Made with Cue mark');
    await expect(card.getByRole('link', { name: `Start ${trialDays}-day free trial` })).toBeVisible();
  }
  await expect(page.getByTestId('pricing-trial')).toContainText(`${trialDays} days of everything, no card needed`);
  await page.getByRole('radio', { name: 'Yearly' }).click();
  for (const p of rows) await expect(page.locator(`[data-plan="${p.id}"]`).getByTestId('plan-price')).toHaveText(`$${p.yearlyMonthly}`);
  await expect(page.getByText(/real-time translation|watermark|2 months free|free plan|Free forever/i)).toHaveCount(0);
  await ctx.close();
  await signedIn.goto('/pricing');
  for (const p of rows) await expect(signedIn.locator(`[data-plan="${p.id}"]`).getByRole('link', { name: `Choose ${p.name}` })).toHaveAttribute('href', '/dashboard/settings?s=plan');
});

async function stubOrSkip(page: Page): Promise<void> {
  const r = await api(page, 'GET', '/api/billing/plans');
  test.skip(!r.json.configured, 'payments not set up on this backend (start it with BILLING_STUB=1)');
  const live = await api(page, 'GET', '/health/live');
  test.skip(live.json.emailOutbox !== true, 'backend is not in EMAIL_MODE=outbox');
}

test('cancel from Settings at the end of the period, then reactivate', async ({ page }) => {
  await page.goto('/dashboard/settings?s=plan');
  await stubOrSkip(page);
  const checkout = await api(page, 'POST', '/api/billing/checkout', { plan: 'pro', interval: 'month' });
  test.skip(!/\/api\/billing\/stub\/checkout\//.test(String(checkout.json.url)), 'not the stub Stripe (or already subscribed)');
  await page.goto(String(checkout.json.url));
  await expect(page.getByText('Payment received.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel plan' })).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: 'Cancel plan' }).click();
  await expect(page.getByRole('heading', { name: 'Cancel your Pro plan?' })).toBeVisible();
  await page.getByLabel(/Why are you leaving/).selectOption('unused');
  await page.getByRole('button', { name: 'Cancel my plan' }).click();
  await expect(page.getByText(/Your plan ends on .+\. You will not be charged again\./)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download all my content' })).toBeVisible();
  // Stripe's own event arrives a moment later; it must not send a second confirmation.
  await expect.poll(() => outbox('billing_cancel_scheduled').length, { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(1500);
  expect(outbox('billing_cancel_scheduled').length).toBe(1);
  expect(outbox('billing_cancel_scheduled')[0].text).toContain('stays in your account');

  await page.getByRole('button', { name: 'Reactivate my plan' }).click();
  await expect(page.getByRole('button', { name: 'Cancel plan' })).toBeVisible();
  await expect.poll(() => outbox('billing_reactivated').length, { timeout: 15_000 }).toBe(1);
});

test('the renewal reminder lands in the outbox once, with the amount', async ({ page }) => {
  await page.goto('/dashboard/settings?s=plan');
  await stubOrSkip(page);
  expect((await api(page, 'POST', '/api/billing/stub/renew-soon', { days: 2 })).status).toBe(200);
  await page.waitForTimeout(1500);
  expect((await api(page, 'POST', '/api/dev/time/lifecycle-tick')).status).toBe(200);
  expect((await api(page, 'POST', '/api/dev/time/lifecycle-tick')).status).toBe(200);
  const mails = outbox('billing_renewal_reminder');
  expect(mails.length).toBe(1);
  // The Pro plan bought above, at its monthly price from plans.ts.
  const pro = ((await api(page, 'GET', '/api/billing/plans')).json.plans as PlanRow[]).find((p) => p.id === 'pro');
  expect(mails[0].text).toContain(`$${pro?.price}.00`);
  expect(mails[0].text).toContain('do=cancel');
});

test('a lifecycle email is sent once and never repeated', async ({ page }) => {
  await page.goto('/dashboard/settings?s=notifications');
  await stubOrSkip(page);
  await expect(page.getByText('Getting started tips')).toBeVisible();
  // A fresh account in the eyes of the scheduler: made yesterday.
  mongo(`db.users.updateOne({ email: ${JSON.stringify(E2E.email)} }, { $set: { createdAt: new Date(Date.now() - 36 * 3600 * 1000) }, $unset: { 'notificationPrefs.lifecycleOff': 1 } })`);
  for (let i = 0; i < 3; i++) expect((await api(page, 'POST', '/api/dev/time/lifecycle-tick')).status).toBe(200);
  expect(outbox('lifecycle_welcome').length).toBe(1);
});
