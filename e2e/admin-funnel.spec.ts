import fs from 'node:fs';
import { test, expect, type Browser, type Page } from './support/test';
import { E2E_PRODUCER, SIGNED_OUT, ensureProducerAccount, mongo, signIn } from './support/helpers';
import { api } from './support/editor';

/**
 * Admin > Trial funnel (components/tape/admin/FunnelPane.tsx, backend
 * GET /api/admin/funnel, services/analytics/funnel.ts; tracker
 * grow-funnel-analytics): a host who is not staff gets 403 from the API and
 * "This page is for the Cue team" on the page; staff see the steps, the
 * weekly cohorts, trial to paid by plan and the biggest drop for one sign-up
 * source, the read is audited, and Export CSV saves the cohort table.
 * The rows are seeded under the "guest_end" source (no other spec signs up
 * that way), so the numbers are exact.
 * Staff = the producer test account (E2E_PRODUCER), whose id must be in the
 * backend's SUPPORT_STAFF_IDS; without it the spec stops with that message.
 */

async function staffPage(browser: Browser): Promise<Page> {
  ensureProducerAccount();
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT, acceptDownloads: true });
  const p = await ctx.newPage();
  await p.goto('/signin');
  await p.getByPlaceholder('you@example.com').fill(E2E_PRODUCER.email);
  await p.getByPlaceholder('Enter your password').fill(E2E_PRODUCER.password);
  await p.getByPlaceholder('Enter your password').press('Enter');
  await p.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
  const me = await api(p, 'GET', '/api/admin/me');
  if (me.status !== 200) throw new Error(`The staff test account is not staff (GET /api/admin/me ${me.status}). Start the backend with SUPPORT_STAFF_IDS=<id of ${E2E_PRODUCER.email}>.`);
  return p;
}

function seed(): void {
  const day = 86_400_000;
  mongo(`db.funnelprogresses.deleteMany({via:"guest_end"});
    const t = Date.now(), d = (n) => new Date(t - n * ${day});
    db.funnelprogresses.insertMany([
      {userId: ObjectId(), signedUpAt: d(20), method: "email", via: "guest_end", verifiedAt: d(19.9), contentAt: d(19), clipAt: d(18), postAt: d(17), paidAt: d(10), paidPlan: "pro"},
      {userId: ObjectId(), signedUpAt: d(20), method: "email", via: "guest_end", verifiedAt: d(19.9), contentAt: d(18), readOnlyAt: d(6)},
      {userId: ObjectId(), signedUpAt: d(16), method: "google", via: "guest_end", verifiedAt: d(16)},
      {userId: ObjectId(), signedUpAt: d(3), method: "email", via: "guest_end"},
    ]);`);
}

test('a host who is not staff cannot open the funnel', async ({ page }) => {
  await signIn(page);
  const r = await api(page, 'GET', '/api/admin/funnel');
  expect([403, 404]).toContain(r.status);
  await page.goto('/admin?tab=funnel');
  await expect(page.getByText('This page is for the Cue team.')).toBeVisible();
});

test('staff read the trial funnel for one source and export it', async ({ browser }) => {
  test.setTimeout(240_000);
  seed();
  const staff = await staffPage(browser);
  const before = Number(mongo('print(db.staffaudits.countDocuments({action:"funnel.view"}))'));

  await staff.goto('/admin?tab=funnel');
  await expect(staff.getByRole('tab', { name: 'Trial funnel' })).toHaveAttribute('aria-selected', 'true');
  await staff.getByTestId('funnel-source').getByRole('radio', { name: /Guest end screen/ }).click();
  await expect(staff.getByTestId('funnel-signups')).toContainText('4');
  await expect(staff.getByTestId('funnel-step-verified')).toContainText('3');
  await expect(staff.getByTestId('funnel-step-content')).toContainText('67% from before');
  await expect(staff.getByTestId('funnel-step-paid')).toContainText('1');
  // Three trials ended (the fourth is 3 days in), one paid: 33%.
  await expect(staff.getByTestId('funnel-paid')).toContainText('33%');
  await expect(staff.getByTestId('funnel-plans').getByRole('row', { name: /Pro/ })).toContainText('1');
  await expect(staff.getByTestId('funnel-drop')).toContainText('lost before');
  await expect(staff.getByText('Biggest drop').first()).toBeVisible();
  await expect(staff.getByTestId('funnel-readonly')).toContainText('1');
  // Sign-ups 20, 16 and 3 days ago: two or three Monday weeks, newest first.
  const weeks = await staff.getByTestId('funnel-cohorts').locator('tbody tr').count();
  expect(weeks === 2 || weeks === 3).toBe(true);
  expect(Number(mongo('print(db.staffaudits.countDocuments({action:"funnel.view"}))'))).toBeGreaterThan(before);

  const [download] = await Promise.all([staff.waitForEvent('download'), staff.getByTestId('funnel-csv').click()]);
  expect(download.suggestedFilename()).toMatch(/^cue-trial-funnel-12w-guest_end-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = fs.readFileSync(await download.path(), 'utf8').trim().split('\n');
  expect(csv[0]).toBe('week_starting,signups,verified,verified_share,content,content_share,clip,clip_share,post,post_share,invite,invite_share,agent,agent_share,day7,day7_share,paid,paid_share,read_only');
  expect(csv.length).toBe(weeks + 1);
  // Nothing personal in the answer the page reads.
  const answer = JSON.stringify((await api(staff, 'GET', '/api/admin/funnel?via=guest_end')).body);
  expect(answer).not.toMatch(/@|userId|[a-f0-9]{24}/);

  mongo('db.funnelprogresses.deleteMany({via:"guest_end"})');
  await staff.context().close();
});
