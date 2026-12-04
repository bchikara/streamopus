import { test, expect, devices, type Page } from './support/test';
// The runner gives every browser the config's Chrome channel and flags; Safari is launched without them.
import { webkit, chromium, type Browser } from 'playwright-core';
import { E2E, SIGNED_OUT, bringOn, guestLeavesGreenRoom, hostEntersStudio, resetSession } from './support/helpers';
import { startLiveKitTunnel, useLiveKitTunnel } from './support/livekit-tls';

/**
 * Guests on phones: iPhone (WebKit with Playwright's mock camera) and Android
 * (Chrome with fake devices), at phone size with touch. Every screen a guest
 * passes must fit the width (no sideways scrolling) and keep its main button
 * on screen.
 */
let stopTunnel: () => void;
test.beforeAll(async () => { stopTunnel = await startLiveKitTunnel(); });
test.afterAll(() => stopTunnel?.());
test.beforeEach(() => resetSession());

async function fitsWidth(page: Page, where: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await page.screenshot({ path: test.info().outputPath(`${where}.png`) });
  expect(overflow, `${where} scrolls sideways by ${overflow}px`).toBeLessThanOrEqual(1);
}

async function phoneGuest(browser: Browser, device: (typeof devices)[string], name: string, host: Page) {
  const ctx = await browser.newContext({ ...device, ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const page = await ctx.newPage();
  await useLiveKitTunnel(page);
  await page.goto(E2E.guestLink);
  await expect(page.getByText("You're invited")).toBeVisible({ timeout: 120_000 });
  await fitsWidth(page, `${name}-join`);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: /Join now/i }).click();
  try {
    await expect(page.getByText('Ready when you are')).toBeVisible({ timeout: 120_000 });
  } catch (e) {
    await page.screenshot({ path: test.info().outputPath(`${name}-stuck.png`) });
    throw e;
  }
  await page.waitForTimeout(1500);
  await fitsWidth(page, `${name}-green-room`);
  const logs: string[] = [];
  page.on('console', (m) => logs.push(`${m.type()} ${m.text().slice(0, 200)}`));
  try {
    await guestLeavesGreenRoom(page);
  } catch (e) {
    await page.screenshot({ path: test.info().outputPath(`${name}-after-allow.png`) });
    console.log(`${name} console:\n${logs.slice(-25).join('\n')}`);
    throw e;
  }
  await fitsWidth(page, `${name}-backstage`);
  await bringOn(host, name);
  await expect(page.getByText(/You.re on stage\./).first()).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(2000);
  await fitsWidth(page, `${name}-on-stage`);
  await expect(page.getByTitle(/Mute your mic|Unmute your mic/).first()).toBeInViewport();
  await expect(page.getByTitle(/Leave session/).first()).toBeInViewport({ ratio: 1 });
  // Chat opens over the screen, not as a sliver beside the video.
  await page.getByRole('tab', { name: 'Chat' }).click();
  const chat = page.getByRole('complementary').first();
  await expect(chat).toBeVisible();
  const box = await chat.boundingBox();
  expect(box!.width).toBeGreaterThan(page.viewportSize()!.width * 0.9);
  await page.waitForTimeout(500); // let the panel finish sliding in
  await fitsWidth(page, `${name}-chat`);
  return ctx;
}

test('iPhone guest: join, green room, backstage, on stage @needs-webkit-camera', async ({ page: host }) => {
  const safari = await webkit.launch({ channel: undefined, args: [] });
  try {
    await hostEntersStudio(host);
    const ctx = await phoneGuest(safari, devices['iPhone 13'], 'iPhone guest', host);
    await ctx.close();
  } finally { await safari.close(); }
});

test('Android guest: join, green room, backstage, on stage', async ({ page: host }) => {
  const chrome = await chromium.launch({ channel: 'chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  try {
    await hostEntersStudio(host);
    const ctx = await phoneGuest(chrome, devices['Pixel 7'], 'Android guest', host);
    await ctx.close();
  } finally { await chrome.close(); }
});
