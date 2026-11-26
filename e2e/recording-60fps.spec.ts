import { test, expect } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, savedTracks } from './support/helpers';

/**
 * 60 fps recording (tracker rec-quality-4k-60). Chrome's fake camera runs at
 * 60 fps here, so getCapabilities reports frameRate.max 60 and the 60 fps
 * choice opens. The host picks 1080p at 60 fps in Settings, records, and the
 * saved camera track is 60 fps (probed after assembly) while the call itself
 * stays capped at 30 (LiveKit's top layer, lib/streaming/captureSize.ts).
 * The test account is on Free; development runs without USAGE_ENFORCE, so
 * the plan does not grey 60 fps out here.
 */

test.use({
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream=fps=60',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-audio-output',
    ],
  },
});

test.beforeEach(() => resetSession());

test('60 fps: the choice opens on a 60 fps camera, shows its size, and the take is saved at 60', async ({ page: host }) => {
  await hostEntersStudio(host);
  await host.getByRole('button', { name: 'More', exact: true }).first().click();
  await host.getByRole('menuitem', { name: /Settings/ }).click();

  const fps60 = host.getByRole('radio', { name: /60 fps/ });
  await expect(fps60).toBeEnabled();
  await host.getByText('Smooth motion, games, demos').click();
  await expect(host.getByText(/Your camera is giving \d+×\d+ at (59|60) fps/)).toBeVisible({ timeout: 20_000 });
  await expect(host.getByText(/Your recording at this setting: about [\d.]+ (MB|GB) per 10 minutes/)).toBeVisible();
  await host.keyboard.press('Escape');

  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(8000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();

  const { status, tracks } = await savedTracks(started);
  expect(status).toBe('ready');
  const cam = tracks.find((t) => t.name === 'E2E Test Host' && t.type === 'video');
  expect(cam, JSON.stringify(tracks)).toBeTruthy();
  expect(cam!.duration).toBeGreaterThan(6);

  // The assembled file's frame rate, read by the take preview job (services/media/takePreview.ts).
  let fps = 0;
  for (let i = 0; i < 20 && !fps; i++) {
    fps = Number(mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${started})}}).sort({createdAt:-1}).limit(1).toArray()[0]; const t=r && db.tracks.findOne({recordingId:r._id,type:"video",sourceType:"camera"}); print(t && t.fps ? t.fps : 0)`));
    if (!fps) await new Promise((r) => setTimeout(r, 3000));
  }
  expect(fps).toBeGreaterThanOrEqual(50);

  // Back to 30 for the other tests, which share this browser profile's saved choice.
  await host.getByRole('button', { name: 'More', exact: true }).first().click();
  await host.getByRole('menuitem', { name: /Settings/ }).click();
  await host.getByText('Talk shows, lighter files').click();
  await host.keyboard.press('Escape');
});

test('Settings page: 60 fps opens once the 60 fps camera is on, with the size line', async ({ page }) => {
  await page.goto('/dashboard/settings?s=video');
  await page.getByRole('button', { name: /Turn on camera/ }).first().click();
  await expect(page.getByRole('radio', { name: '60 fps' })).toBeEnabled({ timeout: 20_000 });
  await expect(page.getByText(/Your recording: about [\d.]+ (MB|GB) per 10 minutes/)).toBeVisible();
});
