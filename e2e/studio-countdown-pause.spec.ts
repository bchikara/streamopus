import { test, expect } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession, savedTracks } from './support/helpers';

/**
 * The countdown before a take and pausing a take (tracker items rec-countdown
 * and rec-pause-resume; frontend components/studio/RecordCountdown.tsx,
 * RecordPauseButton.tsx, lib/recording/takePauses.ts; backend
 * socket/handlers/takeControlHandlers.ts, utils/takePauses.ts).
 *
 *  - Record shows 3-2-1 to the host and the guest at the same moment; the host
 *    can cancel it, and then nothing is recorded.
 *  - Pause stops everyone's capture and the clock, says "Paused" to everyone
 *    (also to someone who joins while paused); Resume carries on in the same
 *    take; ending while paused works; the saved tracks leave the paused
 *    stretches out and stay in line with each other; the take stores its pauses.
 *  - With the countdown switched off, Record starts at once.
 *
 * The timeline math has checks without a browser:
 *   node --experimental-strip-types frontend/lib/recording/__checks__/take-pauses.check.mjs
 *   cd backend && npx tsx src/utils/__checks__/take-pauses.check.ts
 */

const takeCount = () => Number(mongo(`print(db.recordings.countDocuments({sessionId:ObjectId("${E2E.sessionId}")}))`));
const COUNTDOWN_KEY = 'cue:record-countdown-sec';

test.beforeEach(() => { resetSession(); });
test.afterEach(() => { resetSession(); });

test('countdown: everyone sees 3-2-1, the host can cancel, then it starts the take', async ({ page: host, browser }) => {
  await host.addInitScript((key) => { try { window.localStorage.removeItem(key); } catch { /* fresh profile */ } }, COUNTDOWN_KEY);
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'E2E Guest');
  await bringOn(host, 'E2E Guest');

  // On by default, beside Record.
  await host.getByRole('button', { name: 'Recording options' }).click();
  await expect(host.getByRole('switch', { name: 'Countdown before recording' })).toHaveAttribute('aria-checked', 'true');
  await host.keyboard.press('Escape');

  const before = takeCount();
  await host.getByRole('button', { name: /^Record$/ }).click();
  const hostCount = host.getByRole('status', { name: /Recording starts in [123]/ });
  const guestCount = guest.getByRole('status', { name: /Recording starts in [123]/ });
  await expect(hostCount).toBeVisible();
  await expect(guestCount).toBeVisible();
  // Guests see it but cannot cancel it.
  await expect(guestCount.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
  await host.screenshot({ path: test.info().outputPath('countdown-host.png') });
  await guest.screenshot({ path: test.info().outputPath('countdown-guest.png') });

  // Cancel: gone for everyone, and no take.
  await hostCount.getByRole('button', { name: 'Cancel' }).click();
  await expect(hostCount).toHaveCount(0);
  await expect(guestCount).toHaveCount(0, { timeout: 5_000 });
  await host.waitForTimeout(4_000);
  await expect(host.getByText('Not recording').first()).toBeVisible();
  await expect(guest.getByText('Not recording').first()).toBeVisible();

  // Again, to the end: recording starts on its own after 3 s.
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(guestCount).toBeVisible();
  await expect(host.getByText(/Recording · \d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await expect(guest.getByText('You’re being recorded').first()).toBeVisible({ timeout: 30_000 });
  await expect(hostCount).toHaveCount(0);
  await host.waitForTimeout(4_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();
  await expect.poll(takeCount, { timeout: 150_000 }).toBe(before + 1);
  await ctx.close();
});

test('pause and resume: everyone sees Paused, a late joiner too, ending while paused, no dead air', async ({ page: host, browser }) => {
  // Countdown off for this one: the timings below start at the click.
  await host.addInitScript((key) => { try { window.localStorage.setItem(key, '0'); } catch { /* fresh profile */ } }, COUNTDOWN_KEY);
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'E2E Guest');
  await bringOn(host, 'E2E Guest');

  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording · \d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await expect(guest.getByText('You’re being recorded').first()).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(6_000);

  // Pause: one status for everyone, clock held, no "not capturing" alarm.
  await host.getByRole('button', { name: 'Pause recording' }).click();
  await expect(host.getByText(/^Paused · \d+:\d\d/)).toBeVisible({ timeout: 10_000 });
  await expect(guest.getByText('Recording paused')).toBeVisible({ timeout: 10_000 });
  const held = await host.getByText(/^Paused · \d+:\d\d/).textContent();

  // Someone joining while paused sees Paused, not "being recorded".
  const late = await newPerson(browser);
  await guestJoins(late.page, 'E2E Late Guest');
  await bringOn(host, 'E2E Late Guest');
  await expect(late.page.getByText('Recording paused')).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(8_000);
  await expect(host.getByText(held ?? 'Paused')).toBeVisible();
  await expect(host.getByRole('alert').filter({ hasText: 'Not capturing' })).toHaveCount(0);
  await expect(guest.getByRole('alert').filter({ hasText: 'Not capturing' })).toHaveCount(0);
  await host.screenshot({ path: test.info().outputPath('paused-host.png') });
  await guest.screenshot({ path: test.info().outputPath('paused-guest.png') });

  // Resume: the same take carries on.
  await host.getByRole('button', { name: 'Resume recording' }).click();
  await expect(host.getByText(/^Recording · \d+:\d\d/)).toBeVisible({ timeout: 10_000 });
  await expect(guest.getByText('You’re being recorded').first()).toBeVisible({ timeout: 10_000 });
  await expect(late.page.getByText('You’re being recorded').first()).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(6_000);

  // Pause again and end while paused.
  await host.getByRole('button', { name: 'Pause recording' }).click();
  await expect(guest.getByText('Recording paused')).toBeVisible({ timeout: 10_000 });
  await host.waitForTimeout(3_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();

  // About 12 s recorded of about 25 s on the wall: the paused stretches are not in the tracks.
  const { status, tracks } = await savedTracks(started);
  expect(status).toBe('ready');
  const video = tracks.filter((t) => t.type === 'video');
  const h = video.find((t) => t.name === 'E2E Test Host');
  const g = video.find((t) => t.name === 'E2E Guest');
  expect(h && g, JSON.stringify(tracks)).toBeTruthy();
  expect(h!.duration, JSON.stringify(tracks)).toBeGreaterThan(9);
  expect(h!.duration, JSON.stringify(tracks)).toBeLessThan(18);
  expect(Math.abs(h!.duration - g!.duration), JSON.stringify(tracks)).toBeLessThan(1.5);

  const pauses = JSON.parse(mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${started})}}).sort({createdAt:-1}).limit(1).toArray()[0]; print(JSON.stringify((r&&r.pauses)||[]))`)) as Array<{ atSec: number; durationSec: number }>;
  expect(pauses.length, JSON.stringify(pauses)).toBe(2);
  expect(pauses[0].atSec).toBeGreaterThan(4);
  expect(pauses[0].durationSec).toBeGreaterThan(8);
  await late.ctx.close();
  await ctx.close();
});

test('countdown off: Record starts at once', async ({ page: host }) => {
  await host.addInitScript((key) => { try { window.localStorage.removeItem(key); } catch { /* fresh profile */ } }, COUNTDOWN_KEY);
  await hostEntersStudio(host);
  await host.getByRole('button', { name: 'Recording options' }).click();
  const sw = host.getByRole('switch', { name: 'Countdown before recording' });
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await host.keyboard.press('Escape');

  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByRole('status', { name: /Recording starts in/ })).toHaveCount(0);
  await expect(host.getByText(/Recording · \d+:\d\d/)).toBeVisible({ timeout: 15_000 });
  await host.waitForTimeout(3_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();
  await expect(host.getByText(/Recording · /)).toHaveCount(0, { timeout: 30_000 });
});
