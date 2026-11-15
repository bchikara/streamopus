import { test, expect } from '@playwright/test';
// The runner gives every browser the config's Chrome channel and flags; Safari is launched without them.
import { webkit } from 'playwright-core';
import { startLiveKitTunnel, useLiveKitTunnel } from './support/livekit-tls';
import { E2E, SIGNED_OUT, guestJoins, resetSession } from './support/helpers';

// Guests: nobody signed in.
test.use({ storageState: SIGNED_OUT });

test.beforeEach(() => resetSession());

test('guest join page: invite card, name required, then the green room', async ({ page }) => {
  await page.goto(E2E.guestLink);
  await expect(page.getByText("You're invited")).toBeVisible({ timeout: 120_000 });
  const join = page.getByRole('button', { name: /Join now/i });
  await expect(join).toBeDisabled();
  await page.getByLabel('Your name').fill('E2E Guest');
  await expect(join).toBeEnabled();
  await join.click();
  await expect(page.getByText('Ready when you are')).toBeVisible({ timeout: 120_000 });
});

test('a broken link says so and what to do', async ({ page }) => {
  await page.goto('/join/not-a-real-link');
  await expect(page.getByText('This link does not work')).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText(/Ask the host to send you a new one/)).toBeVisible();
});

// Chrome's fake-device flag grants the camera without asking, so this runs in
// Safari (WebKit), which asks first: exactly where a guest could get stuck.
test('a guest can join without camera or mic', async () => {
  const stopTunnel = await startLiveKitTunnel();
  const safari = await webkit.launch({ channel: undefined, args: [] });
  try {
    const ctx = await safari.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, storageState: SIGNED_OUT });
    const page = await ctx.newPage();
    await useLiveKitTunnel(page);
    await guestJoins(page, 'No Camera Guest', { withoutDevices: true });
    await expect(page.getByTitle('Turn on your camera')).toBeVisible();
    await expect(page.getByTitle('Unmute your mic')).toBeVisible();
  } finally { await safari.close(); stopTunnel(); }
});
