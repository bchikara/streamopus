import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession, signIn, LIVEKIT_WS } from './support/helpers';
import { rendererToken } from './support/scenes';
import { openMorePanel } from './support/studioPanels';

/**
 * A clip played into the live show (tracker live-media-playback): the host
 * uploads a clip in Sounds > Clips and it plays. The stream renderer (the page
 * LiveKit egress records, also the finished-show recording) draws it from the
 * file on the server's clock, with no help from the host's browser; a guest
 * hears it through the host's `media:playback` room track; pause stops it
 * everywhere on the same frame; a guest's request is refused.
 */

// 20 s, so the clip is still running when the stream page has loaded it (the 3 s library fixture often ended first).
const FIXTURE = path.join(os.tmpdir(), 'e2e-playback-clip.mp4');
test.beforeAll(() => {
  if (fs.existsSync(FIXTURE)) return;
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=20', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', FIXTURE]);
});
const clipOf = () => JSON.parse(mongo(`const s=db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}); print(JSON.stringify(s.show && s.show.media ? s.show.media : null))`)) as
  { item: { id: string; durationMs: number } | null; playing: boolean; anchorAt: number | null; positionMs: number } | null;

/** The renderer's clip player: where it is, and whether it plays. */
const playerOf = (page: Page) => page.locator('[data-testid="playback-video"]').first().evaluate((v: HTMLVideoElement) => ({ time: v.currentTime, paused: v.paused, muted: v.muted, ready: v.readyState }));

/** Is a remote `media:` track attached and playing on this page? (useRoomClipAudio.ts tags it.) */
const hearsClip = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('audio[data-clip="room"]')).some((a) => !(a as HTMLAudioElement).paused));

test.beforeEach(() => resetSession());
test.afterAll(() => resetSession());

test('host plays a clip; the stream draws it in step, a guest hears it, pause syncs', async ({ page: host, browser }) => {
  test.setTimeout(360_000);
  expect(fs.existsSync(FIXTURE)).toBe(true);
  await signIn(host);
  await hostEntersStudio(host);

  // Guest joins and is brought on stage.
  const { ctx: gctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'Clip Guest');
  await bringOn(host, 'Clip Guest');

  // The stream renderer, joined like egress.
  const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
  const egress = await rctx.newPage();
  await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);

  // Host: Sounds > Clips > Upload a clip. It goes on air at once.
  await openMorePanel(host, 'Sounds');
  const panel = host.getByTestId('clip-panel');
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await panel.locator('input[type="file"]').setInputFiles(FIXTURE);
  await expect(panel.getByTestId('clip-transport')).toBeVisible({ timeout: 60_000 });
  await expect(panel.getByText('On air')).toBeVisible();
  await expect.poll(() => clipOf()?.playing, { timeout: 15_000 }).toBe(true);
  const stored = clipOf();
  expect(stored?.item?.durationMs ?? 0).toBeGreaterThan(0);

  // Egress draws the clip as the top layer and plays it, with sound, at the server's position.
  const layer = egress.locator(`[data-layer="show-media-${stored?.item?.id}"]`);
  await expect(layer).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await playerOf(egress)).ready, { timeout: 30_000 }).toBeGreaterThan(1);
  const at = await playerOf(egress);
  const expected = (Date.now() - (stored?.anchorAt ?? 0)) / 1000;
  expect(at.paused).toBe(false);
  expect(at.muted).toBe(false);
  // Looping is off, so the expected time is clamped to the clip; the renderer allows 0.3 s of drift plus a tick.
  expect(Math.abs(at.time - Math.min(expected, (stored?.item?.durationMs ?? 0) / 1000))).toBeLessThan(0.8);
  await egress.screenshot({ path: test.info().outputPath('egress-playing.png') });

  // The guest hears it through the room track, and sees no controls.
  await expect.poll(() => hearsClip(guest), { timeout: 30_000 }).toBe(true);
  await expect(guest.getByTestId('clip-panel')).toHaveCount(0);
  await expect(guest.getByTestId('clip-now-playing')).toHaveCount(0);

  // A guest's request is refused by the server.
  const guestToken = await guest.evaluate(() => localStorage.getItem('token'));
  const refused = await guest.request.post(`${process.env.E2E_API_URL ?? 'https://localhost:8000'}/api/sessions/${E2E.sessionId}/playback`, { headers: { Authorization: `Bearer ${guestToken}` }, data: { op: 'pause' } });
  expect(refused.status()).toBe(403);

  // Pause: the server holds the frame and every player stops there.
  await panel.getByTestId('clip-play').click();
  await expect.poll(() => clipOf()?.playing, { timeout: 15_000 }).toBe(false);
  const held = (clipOf()?.positionMs ?? 0) / 1000;
  await expect.poll(async () => (await playerOf(egress)).paused, { timeout: 5_000 }).toBe(true);
  expect(Math.abs((await playerOf(egress)).time - held)).toBeLessThan(0.1);
  await host.waitForTimeout(1500);
  expect(Math.abs((await playerOf(egress)).time - held)).toBeLessThan(0.1);
  await expect(host.getByTestId('clip-now-playing')).toBeVisible();

  // Take it off: gone from the stream, and the room track goes.
  await panel.getByTestId('clip-stop').click();
  await expect(layer).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => hearsClip(guest), { timeout: 15_000 }).toBe(false);

  await rctx.close();
  await gctx.close();
});
