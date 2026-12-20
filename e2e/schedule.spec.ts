import { test, expect } from './support/test';
import { mongo, signIn } from './support/helpers';

const NAME = 'E2E booking check';
const cleanUp = () => mongo(`db.sessions.find({name:"${NAME}"}).forEach(s=>{db.projects.deleteOne({_id:s.projectId}); db.sessions.deleteOne({_id:s._id})})`);

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('book a session, get the guest link, then cancel it', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/schedule?book=1');
  await page.locator('#b-name').fill(NAME, { timeout: 120_000 });
  await page.locator('#b-guests').fill('sam@example.com');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Book it' }).click();
  const booked = page.getByRole('region', { name: 'Booked' });
  await expect(booked).toBeVisible({ timeout: 60_000 });
  await expect(booked.getByRole('link', { name: /Add to Google Calendar/ })).toHaveAttribute('href', /calendar\.google\.com.*join%2F/);
  const row = page.getByRole('listitem').filter({ hasText: 'sam@example.com' });
  await expect(row).toContainText(NAME);
  // Quick takes never show up here: they are in the Library.
  await expect(page.getByText(/^Recording – /)).toHaveCount(0);
  await row.getByRole('button', { name: `More for ${NAME}` }).click();
  await page.getByRole('menuitem', { name: 'Cancel booking' }).click();
  await page.getByRole('menuitem', { name: 'Yes, cancel it' }).click();
  await expect(row).toHaveCount(0, { timeout: 20_000 });
});

/**
 * No name needed, and where it streams (tracker ux-bulk-quick-wins): with the
 * name left empty the booking is called after the guest ("Recording with
 * Robin Quickwin", shown as the placeholder first); picking one of the host's
 * setups under "Streams to" stores it as the session's setup, which the
 * studio opens with and Go live picks first.
 */
test('book without typing a name, streaming to a setup', async ({ page }) => {
  const DEFAULT = 'Recording with Robin Quickwin';
  const SETUP = `E2E booking setup ${Date.now()}`;
  const drop = () => mongo(`db.sessions.find({name:"${DEFAULT}"}).forEach(s=>{db.projects.deleteOne({_id:s.projectId}); db.sessions.deleteOne({_id:s._id})}); db.setups.deleteMany({name:/^E2E booking setup /})`);
  drop();
  try {
    await signIn(page);
    await page.goto('/dashboard/setups');
    const made = await page.evaluate(async ({ api, name }) => {
      const r = await fetch(`${api}/api/setups`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
        body: JSON.stringify({ name, destinations: [{ platform: 'twitch', rtmpUrl: 'rtmp://live.twitch.tv/app', streamKey: 'live_e2e_booking' }] }) });
      return { status: r.status, body: await r.json() as { setup?: { id: string } } };
    }, { api: process.env.E2E_API_URL ?? 'https://localhost:8000', name: SETUP });
    expect(made.status).toBe(201);
    const setupId = made.body.setup?.id ?? '';

    await page.goto('/dashboard/schedule?book=1');
    const nameBox = page.getByTestId('booking-name');
    await expect(nameBox).toBeVisible({ timeout: 120_000 });
    await expect(nameBox).toHaveAttribute('placeholder', /^Recording, \w{3} \d/);
    await page.locator('#b-guests').fill('robin.quickwin@example.com');
    await page.keyboard.press('Enter');
    await expect(nameBox).toHaveAttribute('placeholder', DEFAULT);
    await expect(page.getByTestId('booking-default-name')).toHaveText(DEFAULT);

    const streams = page.getByTestId('booking-setup');
    await expect(streams.getByRole('radio', { name: 'Pick at Go live' })).toHaveAttribute('aria-checked', 'true');
    await streams.getByRole('radio', { name: new RegExp(`^${SETUP}`) }).click();
    await expect(streams.getByRole('radio', { name: new RegExp(`^${SETUP}`) })).toContainText('Twitch');
    await page.getByRole('button', { name: 'Book it' }).click();
    await expect(page.getByRole('region', { name: 'Booked' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('listitem').filter({ hasText: 'robin.quickwin@example.com' })).toContainText(DEFAULT);
    expect(mongo(`const s=db.sessions.findOne({name:"${DEFAULT}"}); print(s && s.live ? String(s.live.setupId) : "")`)).toBe(setupId);
  } finally {
    drop();
  }
});
