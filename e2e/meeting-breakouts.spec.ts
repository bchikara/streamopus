import type { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from './support/test';
import { API_URL, guestLeavesGreenRoom, mongo, signIn, SIGNED_OUT } from './support/helpers';

/**
 * Breakout rooms inside a meeting (live-large-meetings phase 2,
 * components/studio/meeting/MeetingBreakouts.tsx): the host makes two rooms,
 * splits three guests automatically and opens them. Each guest's meeting room
 * moves into their breakout room (same gallery and dock, a room chip saying
 * "Not recorded"), showing only the people in it; the host's main room no
 * longer shows them. Recording is refused while rooms are open. The host
 * broadcasts to every room, visits one and comes back, moves a guest to the
 * other room, then brings everyone back (the 60 s countdown, then Close rooms
 * now) and the main room is whole again. The second test lets people choose.
 *
 * Room privacy of the transcript is covered by the db check
 * backend/src/services/__checks__/meeting-room-lines-db.check.ts (no speech in e2e).
 */

let made: string | null = null;
const open: BrowserContext[] = [];

test.afterEach(async () => {
  for (const c of open.splice(0)) await c.close().catch(() => undefined);
  if (made) mongo(`db.meetings.deleteMany({sessionId:ObjectId("${made}")}); db.sessions.deleteOne({_id:ObjectId("${made}")})`);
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
  const gotIt = host.getByRole('button', { name: 'Got it' });
  if (await gotIt.isVisible().catch(() => false)) await gotIt.click();
  return m;
}

async function guest(browser: Browser, token: string, name: string): Promise<Page> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, storageState: SIGNED_OUT, baseURL: test.info().project.use.baseURL });
  open.push(ctx);
  const page = await ctx.newPage();
  await page.goto(`/join/${token}`);
  await page.getByLabel('Your name').fill(name, { timeout: 120_000 });
  await page.getByRole('button', { name: /Join now/i }).click();
  await guestLeavesGreenRoom(page);
  const gotIt = page.getByRole('button', { name: 'Got it' });
  if (await gotIt.isVisible({ timeout: 5_000 }).catch(() => false)) await gotIt.click();
  return page;
}

const roomOf = async (p: Page) => (await p.getByTestId('breakout-room-name').innerText()).trim();

test('meeting breakouts: auto-assign, room galleries, no recording, broadcast, visit, move, bring back', async ({ page: host, browser }) => {
  test.setTimeout(420_000);
  const m = await hostStartsMeeting(host);
  const guests = [await guest(browser, m.token, 'Guest Alpha'), await guest(browser, m.token, 'Guest Beta'), await guest(browser, m.token, 'Guest Gamma')];
  await expect(host.getByTestId('meeting-count')).toHaveText('4 in the meeting', { timeout: 120_000 });

  // Make two rooms from the header, split automatically, open.
  await host.getByTestId('meeting-breakouts').click();
  const panel = host.getByTestId('breakout-panel');
  await panel.getByRole('textbox', { name: 'Name of room 1' }).fill('Design');
  await panel.getByRole('textbox', { name: 'Name of room 2' }).fill('Ops');
  await panel.getByTestId('breakout-save').click();
  await panel.getByTestId('breakout-auto').click();
  await expect(panel.getByTestId('breakout-board').getByRole('region', { name: 'Main room' })).not.toContainText(/Guest/, { timeout: 15_000 });
  await panel.getByTestId('breakout-open').click();

  // Each guest's meeting moves into a room: the same gallery, a room chip, only the people in it.
  for (const g of guests) await expect(g.getByTestId('meeting-room-chip')).toContainText('Not recorded', { timeout: 60_000 });
  for (const g of guests) await expect(g.getByTestId('meeting-gallery')).toBeVisible();
  const rooms = await Promise.all(guests.map(roomOf));
  expect(new Set(rooms)).toEqual(new Set(['Design', 'Ops']));
  const sizes = await Promise.all(guests.map(async (g, i) => { const n = rooms.filter((r) => r === rooms[i]).length; await expect(g.getByTestId('meeting-count')).toHaveText(`${n} in this room`, { timeout: 60_000 }); return n; }));
  expect(sizes.sort().join()).toBe('1,2,2');
  // The host stays in the main room, which no longer shows the people away.
  await expect(host.getByTestId('meeting-room-chip')).toHaveCount(0);
  await expect(host.getByTestId('meeting-count')).toHaveText('1 in the meeting', { timeout: 60_000 });

  // Nothing is recorded while people are in rooms.
  const token = String(await host.evaluate(() => localStorage.getItem('token')));
  const rec = await host.request.post(`${API_URL}/api/sessions/${m.id}/meeting-room/record`, { headers: { Authorization: `Bearer ${token}` }, data: { on: true } });
  expect(rec.status()).toBe(409);

  // A message to every room.
  await panel.getByTestId('breakout-broadcast-input').fill('Five minutes left');
  await panel.getByTestId('breakout-broadcast-send').click();
  for (const g of guests) await expect(g.getByTestId('breakout-broadcast')).toContainText('Five minutes left', { timeout: 15_000 });

  // The host visits Design and comes back.
  await panel.getByTestId('breakout-room-row').filter({ hasText: 'Design' }).getByRole('button', { name: 'Join' }).click();
  await expect(host.getByTestId('breakout-room-name')).toHaveText('Design', { timeout: 60_000 });
  await host.keyboard.press('Escape');
  await host.getByTestId('breakout-back').click();
  await expect(host.getByTestId('meeting-room-chip')).toHaveCount(0, { timeout: 60_000 });

  // Move the guest who is alone into the other room.
  const alone = rooms.findIndex((r) => rooms.filter((x) => x === r).length === 1);
  const other = rooms[alone] === 'Design' ? 'Ops' : 'Design';
  const names = ['Guest Alpha', 'Guest Beta', 'Guest Gamma'];
  await host.getByTestId('meeting-breakouts').click();
  await panel.getByText('Move people').click();
  await panel.getByRole('combobox', { name: `Move ${names[alone]}` }).selectOption({ label: other });
  await expect(guests[alone].getByTestId('breakout-room-name')).toHaveText(other, { timeout: 60_000 });
  await expect(guests[alone].getByTestId('meeting-count')).toHaveText('3 in this room', { timeout: 60_000 });

  // Bring everyone back: the countdown shows, then close at once; the main room is whole again.
  await panel.getByTestId('breakout-bring-back').click();
  for (const g of guests) await expect(g.getByTestId('breakout-closing')).toContainText('Everyone returns to the main room in', { timeout: 15_000 });
  await panel.getByTestId('breakout-close-now').click();
  for (const g of guests) await expect(g.getByTestId('meeting-room-chip')).toHaveCount(0, { timeout: 60_000 });
  await expect(host.getByTestId('meeting-count')).toHaveText('4 in the meeting', { timeout: 60_000 });
  for (const g of guests) await expect(g.getByTestId('meeting-count')).toHaveText('4 in the meeting', { timeout: 60_000 });
});

test('meeting breakouts: people choose their room, with a timer', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  const m = await hostStartsMeeting(host);
  const a = await guest(browser, m.token, 'Guest Alpha');
  await expect(host.getByTestId('meeting-count')).toHaveText('2 in the meeting', { timeout: 120_000 });

  await host.getByTestId('meeting-breakouts').click();
  const panel = host.getByTestId('breakout-panel');
  await panel.getByRole('checkbox', { name: 'Let people choose their room' }).check();
  await panel.getByRole('combobox', { name: 'Timer' }).selectOption('10');
  await panel.getByTestId('breakout-save').click();
  await panel.getByTestId('breakout-open').click();

  const chooser = a.getByTestId('breakout-chooser');
  await expect(chooser).toBeVisible({ timeout: 30_000 });
  await chooser.getByRole('button', { name: /Room 2/ }).click();
  await expect(a.getByTestId('breakout-room-name')).toHaveText('Room 2', { timeout: 60_000 });
  await expect(a.getByTestId('breakout-timer')).toContainText(/\d+:\d\d left/);
  await expect(host.getByTestId('meeting-breakouts')).toContainText('Rooms open');
});
