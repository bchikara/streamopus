import { test, expect, type Page } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, newPerson, resetSession, signIn, LIVEKIT_WS } from './support/helpers';
import { rendererToken } from './support/scenes';
import { openMorePanel } from './support/studioPanels';

/**
 * Soundboard ducking, hotkeys and music beds (tracker live-soundboard, P3):
 * built-in music starts as a music bed (ducks and loops, fades 2 s); a pad
 * gets a key that shows on the pad, studio shortcuts are refused without a
 * modifier, keys are ignored while typing, the stop-all key stops the sound
 * (after the bed's fade), and the settings survive a reload for this user.
 * Play to everyone sends the board's `media:board` track: a guest hears it and
 * the stream renderer takes it. The envelope itself is covered by
 * frontend/lib/audio/__checks__/live-duck.check.mjs.
 */

/** The board's player (MediaSidebar's hidden audio element). */
const board = (page: Page) => page.locator('audio.hidden').first();
const boardPlaying = (page: Page) => board(page).evaluate((a: HTMLAudioElement) => !a.paused);
const hearsBoard = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('audio[data-clip="room"]')).some((a) => !(a as HTMLAudioElement).paused));
/** Audio elements on the stream page fed by a live room track. */
const egressStreams = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('audio')).filter((a) => a.srcObject instanceof MediaStream && (a.srcObject as MediaStream).getAudioTracks().length > 0).length);

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('music bed settings, pad keys, stop all, and the board reaching room and stream', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await signIn(host);
  await hostEntersStudio(host);
  await openMorePanel(host, 'Sounds');

  // Built-in music is a bed: listed under Music beds and marked on the pad.
  const beds = host.getByRole('heading', { name: 'Music beds' });
  await expect(beds).toBeVisible({ timeout: 30_000 });
  const beat = host.getByRole('button', { name: /Background Beat/ });
  await expect(beat).toContainText('Bed');
  await beat.click();
  const settings = host.getByTestId('pad-settings');
  await expect(settings.getByRole('radio', { name: 'Music bed' })).toHaveAttribute('aria-checked', 'true');
  await expect(settings.getByTestId('pad-duck')).toHaveAttribute('aria-checked', 'true');
  await expect(settings.getByTestId('pad-loop')).toHaveAttribute('aria-checked', 'true');

  // A studio shortcut is refused as a plain key.
  await settings.getByTestId('pad-key').click();
  await host.keyboard.press('m');
  await expect(settings.getByRole('status')).toContainText('mute your mic');
  // 1 is free: it shows on the pad.
  await host.keyboard.press('1');
  await expect(settings.getByTestId('pad-key')).toHaveText('1');
  await expect(beat.locator('..').getByTestId('pad-key-hint')).toHaveText('1');

  // Alt for every key: the pad now shows Alt+1 and plain 1 does nothing.
  await host.getByTestId('board-keys').getByRole('radio', { name: 'Alt' }).click();
  await expect(beat.locator('..').getByTestId('pad-key-hint')).toHaveText('Alt+1');
  await host.locator('body').click({ position: { x: 5, y: 5 } });
  await host.keyboard.press('1');
  await host.waitForTimeout(500);
  expect(await boardPlaying(host)).toBe(false);

  // Alt+1 plays it; typing Alt+1 in a text field does not.
  await host.keyboard.press('Alt+1');
  await expect.poll(() => boardPlaying(host), { timeout: 10_000 }).toBe(true);

  // Alt+0 (the default stop-all key, with the board's modifier) stops it after the 2 s fade.
  await host.keyboard.press('Alt+0');
  await expect.poll(() => boardPlaying(host), { timeout: 6_000 }).toBe(false);

  const search = host.getByRole('textbox').first();
  if (await search.count()) {
    await search.focus();
    await host.keyboard.press('Alt+1');
    await host.waitForTimeout(500);
    expect(await boardPlaying(host)).toBe(false);
    await host.locator('body').click({ position: { x: 5, y: 5 } });
  }

  // Saved per user: still there after a reload.
  // A reload in the same tab goes straight back into the studio (no green room).
  await host.reload();
  await expect(host.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 120_000 });
  await openMorePanel(host, 'Sounds');
  await expect(host.getByRole('button', { name: /Background Beat/ }).locator('..').getByTestId('pad-key-hint')).toHaveText('Alt+1', { timeout: 30_000 });

  // Play to everyone: a guest hears the board, the stream renderer takes it.
  const { ctx: gctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'Board Guest');
  await bringOn(host, 'Board Guest');
  const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
  const egress = await rctx.newPage();
  await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
  const before = await egressStreams(egress);

  await host.getByRole('button', { name: /Background Beat/ }).click();
  await host.getByRole('button', { name: 'Play', exact: true }).click();
  await host.getByRole('radio', { name: 'Play to everyone' }).click();
  await expect.poll(() => hearsBoard(guest), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => egressStreams(egress), { timeout: 30_000 }).toBeGreaterThan(before);

  // Stop all while live: the bed fades out and leaves the room.
  await host.locator('body').click({ position: { x: 5, y: 5 } });
  await host.keyboard.press('Alt+0');
  await expect.poll(() => hearsBoard(guest), { timeout: 15_000 }).toBe(false);
  await expect(host.getByRole('radio', { name: 'Play to everyone' })).toBeVisible();

  await rctx.close();
  await gctx.close();
});
