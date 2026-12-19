import type { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from './support/test';
import { API_URL, mongo, signIn, SIGNED_OUT } from './support/helpers';
import { leaveAll, seatPeople, type Seated } from './support/presence';

/**
 * The 25+ quiet start (lib/meeting/large/joinDefaults.ts QUIET_ENTRY_AT,
 * components/studio/greenroom/useQuietEntry.ts): in a meeting that already has
 * 25 or more people, a guest's green room starts with the mic and camera off and
 * says why; they join as they leave them. Below 25 the switches start on.
 *
 * The people in the room are real: guest identities made by the meeting link
 * and a studio socket each (e2e/support/presence.ts), so the server's own
 * present count sees them. Nothing in production counting is changed for the test.
 *
 * Run with E2E_RESET_RATE_LIMITS=1 (27 guest identities from one connection).
 */

let made: string | null = null;
const seated: Seated[] = [];

test.afterEach(async () => {
  leaveAll(seated);
  if (made) mongo(`db.meetings.deleteMany({sessionId:ObjectId("${made}")}); db.participants.deleteMany({sessionId:ObjectId("${made}")}); db.sessions.deleteOne({_id:ObjectId("${made}")})`);
  made = null;
});

function latestMeeting(): { id: string; token: string } {
  return JSON.parse(mongo('const s=db.sessions.find({kind:"meeting"}).sort({createdAt:-1}).limit(1).toArray()[0]; print(JSON.stringify({id:String(s._id),token:s.shareToken}))')) as { id: string; token: string };
}

async function hostStartsMeeting(host: Page): Promise<{ id: string; token: string }> {
  await signIn(host);
  await host.goto('/dashboard');
  await host.getByRole('button', { name: /Start a meeting/ }).click();
  await host.waitForURL(/\/studio\//, { timeout: 60_000 });
  const m = latestMeeting();
  made = m.id;
  await host.getByRole('button', { name: /Enter studio|Join now/i }).first().click({ timeout: 120_000 });
  await expect(host.getByTestId('meeting-gallery')).toBeVisible({ timeout: 120_000 });
  return m;
}

/** The server's count of people in the room, as the green room reads it. */
async function present(host: Page, sessionId: string): Promise<number> {
  const token = String(await host.evaluate(() => localStorage.getItem('token')));
  const r = await host.request.get(`${API_URL}/api/sessions/${sessionId}/meeting-room`, { headers: { Authorization: `Bearer ${token}` } });
  return Number(((await r.json()) as { present?: number }).present ?? -1);
}

/** A guest by the link, up to the green room with the camera and mic allowed. */
async function toGreenRoom(browser: Browser, token: string, name: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, storageState: SIGNED_OUT, baseURL: test.info().project.use.baseURL });
  await ctx.grantPermissions(['camera', 'microphone']);
  const page = await ctx.newPage();
  await page.goto(`/join/${token}`);
  await page.getByLabel('Your name').fill(name, { timeout: 120_000 });
  await page.getByRole('button', { name: /Join now/i }).click();
  await expect(page.getByText('Ready when you are')).toBeVisible({ timeout: 120_000 });
  const allow = page.getByRole('button', { name: /Allow camera and mic/i });
  if (await allow.isVisible({ timeout: 5_000 }).catch(() => false)) await allow.click();
  return { ctx, page };
}

test('a meeting with 25 people: a new guest starts with mic and camera off; below 25 they start on', async ({ page: host, browser }) => {
  test.setTimeout(420_000);
  const m = await hostStartsMeeting(host);

  // The host plus 24 seated people: 25 in the room.
  seated.push(...await seatPeople(m.token, 24, 'Quiet seat'));
  await expect.poll(() => present(host, m.id), { timeout: 60_000 }).toBe(25);
  await expect(host.getByTestId('meeting-count')).toHaveText('25 in the meeting', { timeout: 60_000 });

  const late = await toGreenRoom(browser, m.token, 'Late Guest');
  await expect(late.page.getByTestId('green-room-quiet')).toBeVisible({ timeout: 60_000 });
  await expect(late.page.getByRole('button', { name: 'Unmute your mic' })).toBeVisible();
  await expect(late.page.getByRole('button', { name: 'Turn on your camera' })).toBeVisible();
  // They join as they leave the switches: off.
  await late.page.getByRole('button', { name: /^Join now/i }).click({ timeout: 60_000 });
  await expect(late.page.getByTestId('meeting-gallery')).toBeVisible({ timeout: 120_000 });
  await expect(late.page.getByTitle(/^Unmute your mic/)).toBeVisible({ timeout: 30_000 });
  await late.ctx.close();

  // The person's own choice wins: turning the mic on in a quiet green room joins with it on.
  const chooser = await toGreenRoom(browser, m.token, 'Choosing Guest');
  await expect(chooser.page.getByTestId('green-room-quiet')).toBeVisible({ timeout: 60_000 });
  await chooser.page.getByRole('button', { name: 'Unmute your mic' }).click();
  await chooser.page.getByRole('button', { name: /^Join now/i }).click({ timeout: 60_000 });
  await expect(chooser.page.getByTitle(/^Mute your mic/)).toBeVisible({ timeout: 120_000 });
  await chooser.ctx.close();

  // Fewer than 25: the switches start on, and nothing says the meeting is big.
  for (const p of seated.splice(0, 6)) p.socket.close();
  await expect.poll(() => present(host, m.id), { timeout: 60_000 }).toBeLessThan(25);
  const small = await toGreenRoom(browser, m.token, 'Small Room Guest');
  await expect(small.page.getByRole('button', { name: 'Mute your mic' })).toBeVisible({ timeout: 60_000 });
  await expect(small.page.getByRole('button', { name: 'Turn off your camera' })).toBeVisible();
  await expect(small.page.getByTestId('green-room-quiet')).toHaveCount(0);
  await small.ctx.close();
});
