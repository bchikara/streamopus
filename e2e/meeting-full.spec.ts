/**
 * A meeting at its plan's size (backend services/billing/meetingSeats.ts,
 * config/plans.ts meetingMaxParticipants; docs/PRICING.md "Meetings"):
 *  1. a Creator host (10 people) with 9 others in the room: a new guest from
 *     the join link sees the calm "This meeting is full" card, no red error,
 *     and no plan talk;
 *  2. the host sees one line in the room saying why, with "See plans";
 *  3. someone leaves: the guest's Try again takes them on to the green room.
 *
 * The 9 others are real: guest identities made by the meeting link with a
 * studio socket each (e2e/support/presence.ts), counted by the server's own
 * present count.
 *
 * NEEDS the API started with USAGE_ENFORCE=1 (without it there is no size
 * limit); skipped otherwise. Uses a throwaway host account set to Creator in
 * Mongo (E2E_MONGO_URI / E2E_MONGO_DB), never the test host.
 */
import type { Browser, Page } from '@playwright/test';
import { test, expect } from './support/test';
import { API_URL, SIGNED_OUT, mongo } from './support/helpers';
import { leaveAll, seatPeople, type Seated } from './support/presence';

const seated: Seated[] = [];
let hostId: string | null = null;

test.afterEach(async () => {
  leaveAll(seated);
  if (hostId) mongo(`const u=ObjectId("${hostId}"); const s=db.sessions.find({userId:u}).toArray().map((x)=>x._id); db.meetings.deleteMany({sessionId:{$in:s}}); db.participants.deleteMany({sessionId:{$in:s}}); db.sessions.deleteMany({userId:u}); db.projects.deleteMany({userId:u}); db.users.deleteOne({_id:u})`);
  hostId = null;
});

async function call(page: Page, method: string, url: string): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API_URL, method, url });
}

/** A new account on the Creator plan (a plan set by staff: User.plan), signed in. */
async function creatorHost(browser: Browser): Promise<Page> {
  const email = `meeting-full-${Date.now()}@test.local`;
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT, permissions: ['camera', 'microphone'], baseURL: test.info().project.use.baseURL });
  const page = await ctx.newPage();
  const signup = await page.request.post(`${API_URL}/api/auth/signup`, { data: { name: 'Full Host', email, password: 'TestPass123' } });
  expect(signup.ok()).toBeTruthy();
  mongo(`db.users.updateOne({email:"${email}"},{$set:{emailVerified:true,plan:"creator","onboarding.skippedAt":new Date()}})`);
  hostId = mongo(`print(db.users.findOne({email:"${email}"})._id.toString())`);
  await page.goto('/signin');
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Enter your password').fill('TestPass123');
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
  return page;
}

async function startMeeting(host: Page): Promise<{ id: string; token: string }> {
  await host.goto('/dashboard');
  await host.getByRole('button', { name: /Start a meeting/ }).click({ timeout: 120_000 });
  await host.waitForURL(/\/studio\//, { timeout: 60_000 });
  const m = JSON.parse(mongo(`const s=db.sessions.find({kind:"meeting",userId:ObjectId("${hostId}")}).sort({createdAt:-1}).limit(1).toArray()[0]; print(JSON.stringify({id:String(s._id),token:s.shareToken}))`)) as { id: string; token: string };
  await host.getByRole('button', { name: /Enter studio|Join now/i }).first().click({ timeout: 120_000 });
  await expect(host.getByTestId('meeting-gallery')).toBeVisible({ timeout: 120_000 });
  return m;
}

async function present(host: Page, sessionId: string): Promise<number> {
  return Number((await call(host, 'GET', `/api/sessions/${sessionId}/meeting-room`)).json.present ?? -1);
}

test('a full meeting: the guest sees one calm line, the host sees why, Try again works once someone leaves', async ({ browser }) => {
  test.setTimeout(420_000);
  const host = await creatorHost(browser);
  const access = await call(host, 'GET', '/api/billing/access');
  test.skip(access.json.enforced !== true, 'the API has no size limit (start it with USAGE_ENFORCE=1)');
  expect((access.json.access as { planId?: string }).planId).toBe('creator');

  const m = await startMeeting(host);
  // The host plus 9: the Creator meeting's 10.
  seated.push(...await seatPeople(m.token, 9, 'Full seat'));
  await expect.poll(() => present(host, m.id), { timeout: 60_000 }).toBe(10);

  // 1. A new guest by the link: the calm card, nothing red, no plan words.
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, storageState: SIGNED_OUT, baseURL: test.info().project.use.baseURL });
  await ctx.grantPermissions(['camera', 'microphone']);
  const guest = await ctx.newPage();
  await guest.goto(`/join/${m.token}`);
  await guest.getByLabel('Your name').fill('Late Guest', { timeout: 120_000 });
  await guest.getByRole('button', { name: /Join now/i }).click();
  const card = guest.getByTestId('join-meeting-full');
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card.getByRole('heading')).toHaveText('This meeting is full');
  await expect(card).not.toContainText(/plan|Creator|upgrade/i);
  await expect(guest.locator('#join-error')).toHaveCount(0);
  expect(guest.url()).not.toContain('/studio/');

  // 2. The host's room says why, once, with the way to more seats.
  const line = host.getByTestId('meeting-full-line');
  await expect(line).toContainText('Creator meetings hold up to 10 people', { timeout: 30_000 });
  await expect(line.getByRole('link', { name: 'See plans' })).toHaveAttribute('href', '/dashboard/settings?s=plan');
  await line.getByRole('button', { name: 'Close' }).click();
  await expect(line).toHaveCount(0);

  // 3. Someone leaves; Try again goes on to the green room.
  seated.shift()?.socket.close();
  await expect.poll(() => present(host, m.id), { timeout: 60_000 }).toBe(9);
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(guest.getByText('Ready when you are')).toBeVisible({ timeout: 120_000 });
  await ctx.close();
  await host.context().close();
});
