import type { Page } from '@playwright/test';
import { test, expect } from './support/test';
import { E2E, hostEntersStudio, resetSession, signIn } from './support/helpers';

/**
 * A solo host's join (owner P0, 2026-12-20): the tile said "Camera unavailable" and the indicator stayed on
 * "Joining" while the studio rejoined LiveKit every few seconds, each rejoin closing the connection before it
 * (LiveKit: `closedByClient` right after each join). A camera that would not start after the room connected
 * made the whole join throw, and the studio treated that as a dropped call (lib/streaming/joinErrors.ts).
 */

test.beforeEach(() => resetSession());

const SELF_TILE_PLAYING = () => Array.from(document.querySelectorAll('video')).some((v) => v.readyState >= 2 && v.videoWidth > 0 && !v.paused);

/** LiveKit signal sockets this page opened (each join opens one). */
function countJoins(page: Page): { count: () => number } {
  let n = 0;
  page.on('websocket', (ws) => { if (/\/rtc(\/v1)?\?/.test(ws.url())) n += 1; });
  return { count: () => n };
}

const dock = (page: Page) => page.getByRole('img', { name: /Connection:|video server/ });

test('a solo host sees their own camera and the call connects', async ({ page }) => {
  const joins = countJoins(page);
  await hostEntersStudio(page);
  await expect.poll(() => page.evaluate(SELF_TILE_PLAYING), { timeout: 60_000 }).toBe(true);
  // Connected and calm: no "Joining", "Reconnecting" or "Can't connect" in the dock, and nothing on the tile.
  await expect(dock(page)).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText(/Camera unavailable|Connecting to the video server|Can’t reach the video server/)).toHaveCount(0);
  // It stays joined: one connection, no rejoin loop.
  await page.waitForTimeout(10_000);
  expect(joins.count()).toBe(1);
});

test('a camera that will not start leaves the host in the call with the camera off and Try again', async ({ page }) => {
  await page.addInitScript(() => {
    const md = navigator.mediaDevices;
    const open = md.getUserMedia.bind(md);
    md.getUserMedia = async (c?: MediaStreamConstraints) => {
      if ((window as unknown as { cueFailCamera?: boolean }).cueFailCamera && c?.video) throw new DOMException('Could not start video source', 'NotReadableError');
      return open(c);
    };
  });
  const joins = countJoins(page);
  await signIn(page);
  await page.goto(`/studio/${E2E.sessionId}`);
  const enter = page.getByRole('button', { name: /Enter studio/i });
  await enter.waitFor({ timeout: 120_000 });
  // The green room's preview worked; the camera fails only once the studio opens it (the owner's case).
  await page.evaluate(() => { (window as unknown as { cueFailCamera?: boolean }).cueFailCamera = true; });
  await enter.click();
  await expect(page.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 120_000 });

  await expect(page.getByText(/Your camera didn’t start/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Camera off').first()).toBeVisible();
  await expect(page.getByText('Camera unavailable')).toHaveCount(0);
  await expect(dock(page)).toHaveCount(0, { timeout: 30_000 });
  await page.waitForTimeout(10_000);
  expect(joins.count(), 'no rejoin loop').toBe(1);

  // The camera is free again: Try again turns it on in the same call.
  await page.evaluate(() => { (window as unknown as { cueFailCamera?: boolean }).cueFailCamera = false; });
  await page.getByRole('alert').getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => page.evaluate(SELF_TILE_PLAYING), { timeout: 30_000 }).toBe(true);
  expect(joins.count()).toBe(1);
});

test('a video server that cannot be reached says so, and Try again joins once it is back', async ({ page }) => {
  // The token names a LiveKit address nothing listens on (a server bound to an old address, say).
  let broken = true;
  await page.route('**/api/livekit/token', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({ response: res, json: broken ? { ...body, wsUrl: 'ws://127.0.0.1:9' } : body });
  });
  await hostEntersStudio(page);
  await expect(page.getByText('Can’t reach the video server. Trying again…')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Camera unavailable')).toHaveCount(0);
  await expect(page.getByRole('img', { name: /Can’t reach the video server/ })).toBeVisible();

  broken = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => page.evaluate(SELF_TILE_PLAYING), { timeout: 60_000 }).toBe(true);
  await expect(page.getByText(/Can’t reach the video server/)).toHaveCount(0);
  await expect(dock(page)).toHaveCount(0, { timeout: 30_000 });
});
