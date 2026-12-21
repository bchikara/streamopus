import { test, expect, devices, type Page } from './support/test';
import { chromium, type Browser, type BrowserContext } from 'playwright-core';
import { E2E, SIGNED_OUT, bringOn, guestLeavesGreenRoom, hostEntersStudio, resetSession } from './support/helpers';
import { HOST_STATE } from './support/global-setup';

/**
 * The phone and tablet pass (tracker prod-mobile-browser), all in Chromium
 * with device emulation (WebKit crashes in the green room on this Mac, see
 * STATE.md). One guest per size walks the whole flow: join page, name, green
 * room, backstage, on stage, Chat, People, Polls and Q&A, leave. Every screen
 * must fit the width, keep its main controls on screen and give touch-sized
 * buttons. Landscape on stage and the iPad host layout get their own tests.
 *
 * What emulation cannot prove (needs a real iPhone): iOS Safari's own bars
 * and keyboard, the camera stopping in the background, the wake lock.
 */

const SIZES = [
  { name: 'phone-360', viewport: { width: 360, height: 740 } },
  { name: 'phone-390', viewport: { width: 390, height: 844 } },
  { name: 'phone-430', viewport: { width: 430, height: 932 } },
  { name: 'tablet-768', viewport: { width: 768, height: 1024 } },
] as const;
const PHONE = devices['Pixel 7'];

test.beforeEach(() => resetSession());

async function launch(): Promise<Browser> {
  return chromium.launch({ channel: 'chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
}

async function touchContext(browser: Browser, viewport: { width: number; height: number }): Promise<BrowserContext> {
  return browser.newContext({
    userAgent: PHONE.userAgent, viewport, screen: viewport, deviceScaleFactor: PHONE.deviceScaleFactor,
    isMobile: viewport.width < 700, hasTouch: true, ignoreHTTPSErrors: true, storageState: SIGNED_OUT,
    permissions: ['camera', 'microphone'],
  });
}

async function fits(page: Page, where: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await page.screenshot({ path: test.info().outputPath(`${where}.png`) });
  expect(overflow, `${where} scrolls sideways by ${overflow}px`).toBeLessThanOrEqual(1);
}

/** Every visible button in `scope` is at least 44 by 44 px (with touch, the studio sizes buttons up). */
async function tapTargets(page: Page, where: string, scope = 'footer') {
  const small = await page.locator(`${scope} button:visible`).evaluateAll((els) => els
    .map((el) => { const r = el.getBoundingClientRect(); return { name: el.getAttribute('aria-label') || el.textContent?.trim() || '?', w: Math.round(r.width), h: Math.round(r.height) }; })
    .filter((b) => b.w > 0 && (b.w < 44 || b.h < 44)));
  expect(small, `${where}: buttons smaller than 44 px`).toEqual([]);
}

/**
 * Being brought on is said in the guest's top status line for 6 s (GuestTopBar
 * useJustOnStage, since 0e6c81d44), not in a toast. Matched by its test id, not its words.
 */
async function expectOnStage(page: Page) {
  await expect(page.getByTestId('guest-on-stage-line')).toBeVisible({ timeout: 60_000 });
}

async function joinToGreenRoom(page: Page, name: string, tag: string) {
  await page.goto(E2E.guestLink);
  await expect(page.getByText("You're invited")).toBeVisible({ timeout: 120_000 });
  await fits(page, `${tag}-join`);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: /Join now/i }).click();
  await expect(page.getByText('Ready when you are')).toBeVisible({ timeout: 120_000 });
  await page.waitForTimeout(1500);
  await fits(page, `${tag}-green-room`);
}

async function openPanel(page: Page, tab: string, tag: string, phone: boolean) {
  await page.getByRole('tab', { name: tab }).first().click();
  const panel = page.getByRole('complementary').first();
  await expect(panel).toBeVisible();
  await page.waitForTimeout(400);
  if (phone) {
    // Phones: a bottom sheet across the screen, never a sliver beside the video.
    const box = await panel.boundingBox();
    const vp = page.viewportSize()!;
    expect(box!.width).toBeGreaterThan(vp.width * 0.9);
    expect(box!.y + box!.height).toBeGreaterThan(vp.height - 2);
  }
  await fits(page, `${tag}-${tab.toLowerCase().replace(/\W+/g, '-')}`);
  // The sheet covers the rail on a phone, so it is closed by its own close button.
  await panel.getByRole('button', { name: /close/i }).first().click();
  await expect(panel).toBeHidden();
}

async function guestFlow(browser: Browser, host: Page, size: (typeof SIZES)[number]) {
  const ctx = await touchContext(browser, size.viewport);
  const page = await ctx.newPage();
  const name = `Guest ${size.name}`;
  const phone = size.viewport.width < 640;
  try {
    await joinToGreenRoom(page, name, size.name);
    // Fake devices name no front/back camera, so no flip button; Chrome can pick a speaker, so the row stays.
    await expect(page.getByRole('button', { name: /Use (back|front) camera/ })).toHaveCount(0);
    await guestLeavesGreenRoom(page);
    await fits(page, `${size.name}-backstage`);
    await bringOn(host, name);
    await expectOnStage(page);
    await page.waitForTimeout(1500);
    await fits(page, `${size.name}-on-stage`);
    await expect(page.getByTitle(/Mute your mic|Unmute your mic/).first()).toBeInViewport({ ratio: 1 });
    await expect(page.getByTitle(/Leave session/).first()).toBeInViewport({ ratio: 1 });
    await tapTargets(page, `${size.name} dock`);
    for (const tab of ['Chat', 'People', 'Q&A']) await openPanel(page, tab, size.name, phone);
    await page.getByTitle(/Leave session/).first().click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(page).toHaveURL(/\/(dashboard|signin|$)/, { timeout: 30_000 });
  } finally { await ctx.close(); }
}

for (const size of SIZES) {
  test(`guest on ${size.name}: join to leave fits the screen`, async ({ page: host }) => {
    const browser = await launch();
    try {
      await hostEntersStudio(host);
      await guestFlow(browser, host, size);
    } finally { await browser.close(); }
  });
}

test('phone landscape (844x390): on stage keeps the stage and the controls on screen', async ({ page: host }) => {
  const browser = await launch();
  try {
    await hostEntersStudio(host);
    const ctx = await touchContext(browser, { width: 844, height: 390 });
    const page = await ctx.newPage();
    await joinToGreenRoom(page, 'Landscape guest', 'landscape');
    await guestLeavesGreenRoom(page);
    await bringOn(host, 'Landscape guest');
    await expectOnStage(page);
    await page.waitForTimeout(1500);
    await fits(page, 'landscape-on-stage');
    await expect(page.getByTitle(/Leave session/).first()).toBeInViewport({ ratio: 1 });
    const stage = await page.getByRole('region', { name: 'Stage' }).boundingBox();
    expect(stage!.height, 'stage height in landscape').toBeGreaterThan(180);
    // The chat input stays reachable: the composer is inside the viewport when Chat is open.
    await page.getByRole('tab', { name: 'Chat' }).first().click();
    const input = page.getByRole('complementary').first().getByRole('textbox').first();
    await expect(input).toBeInViewport();
    await ctx.close();
  } finally { await browser.close(); }
});

test('join page is sized to the visible screen (no scroll under the browser bars)', async () => {
  const browser = await launch();
  try {
    const ctx = await touchContext(browser, { width: 390, height: 844 });
    const page = await ctx.newPage();
    await page.goto(E2E.guestLink);
    await expect(page.getByText("You're invited")).toBeVisible({ timeout: 120_000 });
    // dvh-sized pages report the same height as the window (no extra scroll under the browser bars).
    const extra = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    expect(extra).toBeLessThanOrEqual(1);
    await ctx.close();
  } finally { await browser.close(); }
});

test('host on an iPad (768x1024): stage tile controls show without hover', async ({ browser }) => {
  // The suite's own browser (Chrome with fake devices) signed in as the host, at iPad size with touch and no hover.
  const ctx = await browser.newContext({
    viewport: { width: 768, height: 1024 }, screen: { width: 768, height: 1024 }, hasTouch: true,
    ignoreHTTPSErrors: true, storageState: HOST_STATE, permissions: ['camera', 'microphone'],
  });
  const guestBrowser = await launch();
  try {
    const host = await ctx.newPage();
    await hostEntersStudio(host);
    await fits(host, 'ipad-host-studio');
    const gctx = await touchContext(guestBrowser, { width: 390, height: 844 });
    const guest = await gctx.newPage();
    await joinToGreenRoom(guest, 'Tablet check guest', 'ipad-guest');
    await guestLeavesGreenRoom(guest);
    await bringOn(host, 'Tablet check guest');
    // hover: none -> the hover row is hidden and the tile shows one Actions button instead
    // (StageTileActions); pressing it lays Talk, Backstage, mute and remove over the tile.
    const actions = host.getByRole('button', { name: 'Actions for Tablet check guest' });
    await expect(actions).toBeVisible({ timeout: 60_000 });
    await expect(actions).toBeInViewport();
    await actions.click();
    const sheet = host.getByRole('group', { name: 'Actions for Tablet check guest' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('button', { name: /Backstage/ })).toBeVisible();
    await fits(host, 'ipad-host-with-guest');
    await sheet.getByRole('button', { name: 'Close actions' }).click();
    await expect(sheet).toBeHidden();
    await gctx.close();
  } finally { await guestBrowser.close(); await ctx.close(); }
});
