import { test, expect } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession, savedTracks } from './support/helpers';

/**
 * The guest's network drops for 20 s in the middle of a take (tracker
 * rec-segment-upload). Their recorder never stops: chunks wait in the crash
 * journal and the streamed segment upload resumes when the network is back
 * (frontend lib/upload/streamingSegment.ts). Meanwhile the guest reads the
 * calm line "Offline · recording continues, will upload when you're back".
 * After the take the guest's track is assembled with the take's full length
 * and no gaps recorded on their part of the take.
 *
 * Pure rules: frontend/lib/recording/__checks__/offline-upload.check.mjs and
 * segmented-take.check.mjs (16), backend services/__checks__/take-gaps.check.ts.
 */

const OFFLINE_MS = 20_000;
/**
 * How much shorter the guest's track may be than the host's. Every device
 * places its track on the take's start (the host's recorder start, dated by
 * the server; frontend lib/recording/takeOrigin.ts), and the stitcher pads a
 * late first segment only from 0.5 s (backend takeStitchService MIN_GAP_SEC),
 * so a guest may begin up to 0.5 s late plus the time the start message spent
 * in transit. A lost offline stretch would make it 20 s shorter.
 */
const START_TOLERANCE_SEC = 1;
/** Frame and container rounding on top of the measured stop delay. */
const END_SLACK_SEC = 0.5;

test.beforeEach(() => resetSession());
test.afterEach(() => resetSession());

test('network drop mid-take: guest keeps recording, sees the offline line, full-length take is saved', async ({ page: host, browser }) => {
  test.setTimeout(6 * 60_000);
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'E2E Guest');
  await bringOn(host, 'E2E Guest');

  const since = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await expect(guest.getByTestId('recording-notice').getByText('You’re being recorded', { exact: true })).toBeVisible();
  const recordStartedAt = Date.now();
  await guest.waitForTimeout(10_000);

  // The guest drops off the network for 20 s: recording must carry on locally.
  await ctx.setOffline(true);
  await expect(guest.getByText('Offline · recording continues, will upload when you’re back')).toBeVisible({ timeout: 10_000 });
  await expect(guest.getByRole('alert').filter({ hasText: /did not upload|Not capturing/ })).toHaveCount(0);
  await guest.screenshot({ path: test.info().outputPath('guest-offline-line.png') });
  await guest.waitForTimeout(OFFLINE_MS);
  await ctx.setOffline(false);
  await expect(guest.getByText(/Offline · recording continues/)).toHaveCount(0, { timeout: 30_000 });

  await guest.waitForTimeout(8_000);
  const stopClickedAt = Date.now();
  await host.getByRole('button', { name: /^Stop/ }).first().click();
  const recordedSec = (Date.now() - recordStartedAt) / 1000;
  // The guest records until the room's stop reaches them; their line changes in the same handler that stops the recorder,
  // so the time until it changes bounds how much longer their track may run than the host's.
  await expect(guest.getByTestId('recording-notice').getByText('You’re being recorded', { exact: true })).toHaveCount(0, { timeout: 30_000 });
  const guestStopLagSec = (Date.now() - stopClickedAt) / 1000;

  await expect(guest.getByText('Safe to close · your recording is saved').first()).toBeVisible({ timeout: 150_000 });
  await expect(guest.getByRole('alert').filter({ hasText: 'did not upload' })).toHaveCount(0);

  // The guest's track spans the whole take, the offline stretch included.
  const { status, tracks } = await savedTracks(since);
  expect(status).toBe('ready');
  const guestVideo = tracks.find((t) => t.name === 'E2E Guest' && t.type === 'video');
  const hostVideo = tracks.find((t) => t.name === 'E2E Test Host' && t.type === 'video');
  expect(guestVideo && hostVideo, JSON.stringify(tracks)).toBeTruthy();
  // Lined up with the host's track (who never went offline): it starts with the take, so it is not shorter,
  // and it runs on only until the stop reached the guest.
  const diffSec = guestVideo!.duration - hostVideo!.duration;
  expect(diffSec, `guest ${guestVideo!.duration}s, host ${hostVideo!.duration}s`).toBeGreaterThanOrEqual(-START_TOLERANCE_SEC);
  expect(diffSec, `guest ${guestVideo!.duration}s, host ${hostVideo!.duration}s, stop reached the guest after ${guestStopLagSec}s`).toBeLessThanOrEqual(guestStopLagSec + END_SLACK_SEC);
  expect(guestVideo!.duration).toBeGreaterThan(recordedSec - 3);

  // And no hole was recorded on the guest's part of the take.
  const gaps = mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${since})}}).sort({createdAt:-1}).limit(1).toArray()[0]; const parts=(r&&r.takeParts)||{}; print(JSON.stringify(Object.values(parts).flatMap(p=>p.gaps||[])))`);
  expect(JSON.parse(gaps || '[]')).toEqual([]);
  await ctx.close();
});
