/**
 * The 14-day trial and the read-only state after it (owner decision 2026-12-19,
 * backend utils/billing/entitlement.ts, frontend lib/billing/accessView.ts and
 * lib/billing/paywall.ts):
 *  1. a new account starts on the trial: Today says "14 days left in your trial";
 *  2. its trial runs out (users.trialEndsAt moved into the past): the read-only line shows;
 *  3. a gated action (Record, which makes a new session: POST /api/sessions, action
 *     'schedule') opens the one upgrade dialog with the server's sentence, and no red error;
 *  4. reading still works: the Library opens and the account's lists load;
 *  5. paying through the stub checkout lifts it: the line is gone and Record opens the studio.
 *
 * NEEDS the API started with BILLING_STUB=1 (the in-process fake Stripe; never in
 * production) and USAGE_ENFORCE=1 (without it nothing is refused). Skipped otherwise.
 * Uses a throwaway account (Mongo via E2E_MONGO_URI / E2E_MONGO_DB), never the test host.
 */
import { test, expect } from './support/test';
import { SIGNED_OUT, mongo, API_URL } from './support/helpers';
import type { Browser, Page } from '@playwright/test';

const API = API_URL;

async function call(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

async function newAccount(browser: Browser): Promise<{ page: Page; id: string; close: () => Promise<void> }> {
  const email = `trial-${Date.now()}@test.local`;
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT, permissions: ['camera', 'microphone'] });
  const page = await ctx.newPage();
  const signup = await page.request.post(`${API}/api/auth/signup`, { data: { name: 'Trial Tester', email, password: 'TestPass123' } });
  expect(signup.ok()).toBeTruthy();
  // Past the two start questions (they redirect Today on the client, after the first URL settles).
  mongo(`db.users.updateOne({email:"${email}"},{$set:{emailVerified:true,"onboarding.skippedAt":new Date()}})`);
  const id = mongo(`print(db.users.findOne({email:"${email}"})._id.toString())`);
  await page.goto('/signin');
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Enter your password').fill('TestPass123');
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
  const close = async () => {
    mongo(`const u=ObjectId("${id}"); const p=db.projects.find({userId:u}).toArray().map((x)=>x._id); db.recordings.deleteMany({projectId:{$in:p}}); db.projects.deleteMany({userId:u}); db.sessions.deleteMany({userId:u}); db.users.deleteOne({_id:u})`);
    await ctx.close();
  };
  return { page, id, close };
}

/** Today, past the two start questions a new account is sent to first. */
async function today(page: Page): Promise<void> {
  await page.goto('/dashboard');
  await page.waitForURL(/\/dashboard(\/start)?$/, { timeout: 120_000 });
  if (page.url().endsWith('/dashboard/start')) {
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await page.waitForURL(/\/dashboard$/, { timeout: 60_000 });
  }
}

const recordKey = (page: Page) => page.getByRole('region', { name: 'Start' }).getByRole('button', { name: /^Record( R)?$/ });

test('trial, then read-only with one upgrade path, then paid', async ({ browser }) => {
  test.setTimeout(300_000);
  const { page, id, close } = await newAccount(browser);
  try {
    await today(page);
    const plans = await call(page, 'GET', '/api/billing/plans');
    const access = await call(page, 'GET', '/api/billing/access');
    test.skip(!plans.json.configured, 'payments not set up on this API (start it with BILLING_STUB=1)');
    test.skip(access.json.enforced !== true, 'the API does not refuse anything (start it with USAGE_ENFORCE=1)');
    const trialDays = Number(plans.json.trialDays);

    // 1. The trial, with all its days left.
    expect((access.json.access as { state: string }).state).toBe('trial');
    await expect(page.getByTestId('access-banner-trial')).toContainText(`${trialDays} days left in your trial`, { timeout: 60_000 });
    await expect(page.getByTestId('access-banner-trial').getByRole('link', { name: 'Choose a plan' })).toHaveAttribute('href', '/dashboard/settings?s=plan');

    // 2. The trial runs out.
    mongo(`db.users.updateOne({_id:ObjectId("${id}")},{$set:{trialEndsAt:new Date(Date.now()-2*86400000)}})`);
    await page.reload();
    const banner = page.getByTestId('access-banner-read-only');
    await expect(banner).toContainText('Your trial has ended. Your account is read-only: you can watch and download everything.', { timeout: 60_000 });
    await expect(page.getByTestId('access-banner-trial')).toHaveCount(0);

    // 3. A gated action: the dialog says the server's own sentence; the button is never dead and nothing turns red.
    await recordKey(page).click();
    const dialog = page.getByTestId('upgrade-dialog');
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await expect(dialog).toContainText(/Your free trial has ended, so .+ is paused\. Choose a plan to carry on\./);
    await expect(dialog).toContainText('Download everything you made');
    await expect(page.getByText('Could not start a take')).toHaveCount(0);
    expect(page.url()).not.toContain('/studio/');
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(dialog).toHaveCount(0);

    // 4. Reading still works: lists load and the Library opens, with the read-only line on it.
    expect((await call(page, 'GET', '/api/sessions')).status).toBe(200);
    expect((await call(page, 'GET', '/api/billing')).status).toBe(200);
    await page.goto('/dashboard/library');
    await expect(page.getByTestId('access-banner-read-only')).toBeVisible({ timeout: 60_000 });

    // Settings > Plan says read-only calmly, with how long files are kept, and offers the paid plans only.
    await page.goto('/dashboard/settings?s=plan');
    await expect(page.getByTestId('plan-state')).toHaveAttribute('data-state', 'read-only', { timeout: 60_000 });
    await expect(page.getByTestId('plan-read-only')).toContainText('Your files are kept until at least');
    await expect(page.getByTestId('plan-cards').locator('[data-plan]')).toHaveCount(3);

    // 5. Pay through the stub checkout.
    const checkout = await call(page, 'POST', '/api/billing/checkout', { plan: 'creator', interval: 'month' });
    test.skip(!/\/api\/billing\/stub\/checkout\//.test(String(checkout.json.url)), 'not the stub Stripe');
    await page.goto(String(checkout.json.url));
    await expect(page.getByText('Payment received.')).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => ((await call(page, 'GET', '/api/billing/access')).json.access as { state: string }).state, { timeout: 30_000 }).toBe('paid');

    await today(page);
    await expect(page.getByTestId('access-banner-read-only')).toHaveCount(0);
    await expect(page.getByTestId('access-banner-trial')).toHaveCount(0);
    await recordKey(page).click();
    await expect(page).toHaveURL(/\/studio\//, { timeout: 120_000 });
    await expect(page.getByTestId('upgrade-dialog')).toHaveCount(0);
  } finally {
    await close();
  }
});
