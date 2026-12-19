import { test, expect, type Page } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, SIGNED_OUT, signIn } from './support/helpers';

/**
 * Creator money (tracker mon-tips, mon-memberships) against the fake Stripe
 * Connect (backend PAYMENTS_STUB=1, never in production; EMAIL_MODE=outbox):
 *  1. a viewer tips from the watch page; the host's studio Alerts card shows
 *     it and Settings > Tips and members lists it with the total;
 *  2. a fan joins a tier on the creator page, opens a members-only replay
 *     from their member page, cancels in one click (access stays to the
 *     period end), and access ends when the period does.
 * Skipped against a backend without PAYMENTS_STUB. Run on an isolated stack.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';

async function api(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

const hostId = (): string => mongo(`print(db.users.findOne({email:"${E2E.email}"})._id.toString())`);

/** Stripe connected through the stub's onboarding, and money settings reset. */
async function readyToSell(page: Page): Promise<void> {
  await signIn(page);
  mongo(`db.creatormoneys.deleteMany({}); db.tips.deleteMany({}); db.membertiers.deleteMany({}); db.memberships.deleteMany({}); db.registrants.deleteMany({source:"member"})`);
  const on = await api(page, 'POST', '/api/payouts/onboarding', { country: 'US' });
  test.skip(on.status === 503, 'payments not set up on this backend (start it with PAYMENTS_STUB=1)');
  expect(on.status).toBe(200);
  const p = await api(page, 'GET', '/api/payouts?fresh=1');
  expect((p.json.payouts as { ready: boolean }).ready).toBe(true);
}

async function switchOn(page: Page, name: string): Promise<void> {
  const sw = page.getByRole('switch', { name, exact: true });
  await expect(sw).toBeEnabled();
  if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
}

test.describe.configure({ mode: 'serial' });
test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('a viewer tips during the show: the studio alert shows and the creator sees the tip', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await readyToSell(host);
  await host.goto('/dashboard/settings?s=money');
  await switchOn(host, 'Tips');

  // The test session is a webinar with a registered viewer.
  const saved = await api(host, 'PUT', `/api/webinars/session/${E2E.sessionId}`, { open: true, members: { only: false, tierIds: [] } });
  expect(saved.status).toBe(200);
  const publicId = (saved.json.webinar as { publicId: string }).publicId;
  // Booked for tomorrow, so registration is open (the watch page shows the countdown, with the Tip button).
  const was = mongo(`print(JSON.stringify(db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")},{date:1,startTime:1,endTime:1})))`);
  mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{date:new Date(Date.now()+86400000),startTime:"10:00",endTime:"11:00"}}); db.registrants.deleteMany({email:"fan-tip@test.local"})`);
  test.info().annotations.push({ type: 'session-before', description: was });
  const reg = await api(host, 'POST', `/api/webinars/public/${publicId}/register`, { name: 'Tip Fan', email: 'fan-tip@test.local', consent: true, answers: {}, timezone: 'UTC', website: '' });
  const watchUrl = String(reg.json.watchUrl ?? '');
  expect(watchUrl).toContain('/watch/');

  await hostEntersStudio(host);
  await host.getByRole('tab', { name: 'Show' }).click();
  const panel = host.getByRole('complementary').filter({ has: host.getByRole('heading', { name: 'Show' }) }).filter({ visible: true }).last();
  const card = panel.getByRole('region', { name: 'Alerts' }).first();
  await card.getByRole('button', { name: /^Alerts/ }).click();
  await expect(card.locator('[data-alert-now]')).toBeVisible();

  const vctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const viewer = await vctx.newPage();
  await viewer.goto(new URL(watchUrl).pathname);
  await viewer.locator('[data-tip-button]').click();
  const form = viewer.locator('[data-tip-form]');
  await form.getByRole('radio', { name: 'Other' }).click();
  await form.getByLabel(/Your amount/).fill('7');
  await form.getByLabel(/Your name/).fill('E2E Fan');
  await form.getByLabel(/Message/).fill('Loved the show');
  const [stripe] = await Promise.all([viewer.waitForEvent('popup'), form.getByRole('button', { name: /^Tip / }).click()]);
  await stripe.waitForURL(/\/tip\/.+\?tip=thanks/, { timeout: 60_000 });
  await expect(stripe.getByText('Thank you for the tip')).toBeVisible();

  await expect(card.locator('[data-alert-now]')).toContainText('E2E Fan', { timeout: 15_000 });
  await expect(card.locator('[data-alert-now]')).toContainText('7');

  await host.goto('/dashboard/settings?s=money');
  await expect(host.locator('[data-tip-row="E2E Fan"]')).toContainText('Loved the show');
  await expect(host.locator('[data-tip-totals]')).toContainText('from 1 tip');
  await vctx.close();
});

/** An ended show of the host with a finished-show recording, so its watch page is the replay. */
function endedShow(): string {
  const owner = hostId();
  return mongo(`const s = ObjectId(); const r = ObjectId();
    db.sessions.insertOne({_id: s, shareToken: s.toString(), userId: ObjectId("${owner}"), name: "Members replay", date: new Date(Date.now() - 2*86400000), startTime: "10:00", endTime: "11:00", timezone: "UTC", status: "ended", endedAt: new Date(Date.now() - 2*86400000 + 39600000), createdAt: new Date(), updatedAt: new Date()});
    db.recordings.insertOne({_id: r, sessionId: s, userId: ObjectId("${owner}"), title: "Members replay", status: "completed", createdAt: new Date(), updatedAt: new Date()});
    db.tracks.insertOne({recordingId: r, sessionId: s, sourceType: "program", s3Key: "uploads/e2e/members-replay-" + s.toString() + ".mp4", name: "replay.mp4", createdAt: new Date(), updatedAt: new Date()});
    print(s.toString())`);
}

test('join a tier, open a members-only replay, cancel in one click, access ends at period end', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await readyToSell(host);
  const tier = await api(host, 'POST', '/api/money/tiers', { name: 'Backstage', price: 500, currency: 'usd', perks: 'Members-only replays' });
  expect(tier.status).toBe(201);
  await host.goto('/dashboard/settings?s=money');
  await switchOn(host, 'Memberships');
  await expect(host.locator('[data-tier-row="Backstage"]')).toBeVisible();

  const sid = endedShow();
  const saved = await api(host, 'PUT', `/api/webinars/session/${sid}`, { members: { only: true, tierIds: [] } });
  expect(saved.status).toBe(200);
  const webinarPid = (saved.json.webinar as { publicId: string }).publicId;
  const pagePid = ((await api(host, 'GET', '/api/money/settings')).json.settings as { publicId: string }).publicId;

  const fctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const fan = await fctx.newPage();
  // The registration page is closed to non-members.
  await fan.goto(`/register/${webinarPid}`);
  await expect(fan.locator('[data-members-gate]')).toContainText('Backstage');
  await fan.getByRole('link', { name: 'Join to watch' }).click();
  await fan.locator('[data-tier="Backstage"]').getByRole('button', { name: 'Join' }).click();
  const join = fan.locator('[data-join-form]');
  await join.getByLabel('Email').fill('fan-member@test.local');
  await join.getByRole('button', { name: 'Continue to payment' }).click();
  await fan.waitForURL(/\/members\/[A-Za-z0-9_-]{32}$/, { timeout: 60_000 });
  await expect(fan.locator('[data-member-status]')).toHaveText('Active', { timeout: 20_000 });
  await expect(fan.locator('[data-member-line]')).toContainText('Renews on');
  const memberUrl = fan.url();

  // The members-only replay opens from the member page.
  await fan.locator('[data-member-show="Members replay"]').getByRole('button', { name: 'Watch' }).click();
  await fan.waitForURL(/\/watch\//);
  await expect(fan.getByText(/^Replay/).first()).toBeVisible({ timeout: 30_000 });
  const watchUrl = fan.url();

  // One click cancels; access stays until the period end.
  await fan.goto(memberUrl);
  await fan.locator('[data-member-cancel]').click();
  await expect(fan.locator('[data-member-line]')).toContainText('You keep access until');
  await expect(fan.locator('[data-member-keep]')).toBeVisible();
  await fan.goto(watchUrl);
  await expect(fan.getByText(/^Replay/).first()).toBeVisible({ timeout: 30_000 });

  // The paid month ends: access ends with it.
  const ended = await fan.request.post(`${API}/api/payments/stub/end-period`, { data: { email: 'fan-member@test.local' } });
  expect(ended.status()).toBe(200);
  await expect.poll(() => mongo('print(db.memberships.findOne({email:"fan-member@test.local"}).status)'), { timeout: 20_000 }).toBe('canceled');
  await fan.goto(watchUrl);
  await expect(fan.getByText(/watch link does not work/i)).toBeVisible({ timeout: 30_000 });
  await fan.goto(memberUrl);
  await expect(fan.locator('[data-member-line]')).toContainText('has ended');
  await fctx.close();
  mongo(`db.tracks.deleteMany({sessionId:ObjectId("${sid}")}); db.recordings.deleteMany({sessionId:ObjectId("${sid}")}); db.sessions.deleteOne({_id:ObjectId("${sid}")}); db.webinars.deleteOne({sessionId:ObjectId("${sid}")})`);
});
