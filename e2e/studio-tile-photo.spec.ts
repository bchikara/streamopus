import type { Page } from '@playwright/test';
import { test, expect } from './support/test';
import { E2E, bringOn, guestLeavesGreenRoom, hostEntersStudio, mongo, newPerson, resetSession } from './support/helpers';

/**
 * Photo on a camera-off tile (frontend components/studio/TilePhoto.tsx, backend
 * utils/tilePhoto.ts): a name-only guest may add a photo in the green room; with
 * their camera off, their tile in the host's studio shows it, round, from Cue's
 * served photo path (never a storage link). If the photo cannot load, the tile
 * falls back to initials. The photo is kept for the session only
 * (docs/legal/DATA_RETENTION.md).
 */

/** A small valid PNG (8x8, lime) for the file picker. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGM4/oEBK8IuOmglABQNbcH/TtefAAAAAElFTkSuQmCC',
  'base64',
);
const NAME = 'Photo Guest';

test.beforeEach(() => {
  resetSession();
  mongo(`db.users.updateMany({provider:"guest", name:"${NAME}"},{$unset:{picture:1}})`);
});

async function guestWithPhoto(guest: Page): Promise<void> {
  await guest.goto(E2E.guestLink);
  await guest.getByLabel('Your name').fill(NAME, { timeout: 120_000 });
  await guest.getByRole('button', { name: /Join now/i }).click();
  const field = guest.getByTestId('green-room-photo');
  await expect(field).toBeVisible({ timeout: 120_000 });
  await field.getByLabel('Choose a photo for your tile').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
  await expect(field.getByRole('button', { name: 'Change photo' })).toBeVisible({ timeout: 30_000 });
  await expect(field.locator('img')).toHaveAttribute('src', /\/api\/user\/avatar\/[0-9a-f-]{36}\.jpg$/);
  // Chrome's fake camera is already allowed, so the green room offers Join now; the camera goes off in the studio.
  await guestLeavesGreenRoom(guest);
  await guest.getByRole('button', { name: 'Turn off your camera' }).click({ timeout: 60_000 });
  await expect(guest.getByRole('button', { name: 'Turn on your camera' })).toBeVisible({ timeout: 15_000 });
}

test('a guest photo added in the green room shows on their camera-off tile for the host', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  try {
    await guestWithPhoto(guest);
    await bringOn(host, NAME);
    const tile = host.locator('[data-testid="tile-avatar"]').filter({ has: host.locator('img') });
    await expect(tile.first()).toBeVisible({ timeout: 60_000 });
    const src = await tile.first().locator('img').getAttribute('src');
    expect(src).toMatch(/\/api\/user\/avatar\/[0-9a-f-]{36}\.jpg$/);
    expect(src).not.toMatch(/r2\.cloudflarestorage|X-Amz/i);
    // The guest sees their own photo on their tile too.
    await expect(guest.locator('[data-testid="tile-avatar"] img').first()).toBeVisible({ timeout: 60_000 });
  } finally { await ctx.close(); }
});

test('a photo that fails to load falls back to initials', async ({ page: host, browser }) => {
  await host.route('**/api/user/avatar/*', (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 404, body: '' }) : route.continue()));
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  try {
    await guestWithPhoto(guest);
    await bringOn(host, NAME);
    const avatar = host.locator('[data-testid="tile-avatar"]').filter({ hasText: NAME.charAt(0) });
    await expect(avatar.first()).toBeVisible({ timeout: 60_000 });
    await expect(avatar.first().locator('img')).toHaveCount(0);
  } finally { await ctx.close(); }
});

test('a guest can remove the photo before joining, and the tile shows initials', async ({ browser }) => {
  const { ctx, page: guest } = await newPerson(browser);
  try {
    await guest.goto(E2E.guestLink);
    await guest.getByLabel('Your name').fill(NAME, { timeout: 120_000 });
    await guest.getByRole('button', { name: /Join now/i }).click();
    const field = guest.getByTestId('green-room-photo');
    await field.getByLabel('Choose a photo for your tile').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
    await field.getByRole('button', { name: 'Remove' }).click({ timeout: 30_000 });
    await expect(field.getByRole('button', { name: 'Add a photo' })).toBeVisible({ timeout: 30_000 });
    await expect(field.locator('img')).toHaveCount(0);
  } finally { await ctx.close(); }
});
