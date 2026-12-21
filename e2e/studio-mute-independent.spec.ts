import type { Page } from '@playwright/test';
import { test, expect } from './support/test';
import { hostEntersStudio, resetSession } from './support/helpers';

/**
 * Owner bug 2026-12-20: turning the mic off made their own camera on the stage go black or off. Muting is
 * the track's own switch: the camera's track, the element showing it and its picture never change for a
 * mic toggle, and the mic's track never changes for a camera toggle (lib/streaming/LiveKitManager.ts).
 */

test.beforeEach(() => resetSession());

interface Watch { tracks: string[]; reloads: number; dark: number; frames: number; elements: number }

/** Watches the biggest playing video (your stage tile): its track ids, element reloads and dark frames. */
async function watchSelfTile(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w: Watch = { tracks: [], reloads: 0, dark: 0, frames: 0, elements: 0 };
    (window as unknown as { cueWatch: Watch }).cueWatch = w;
    const canvas = document.createElement('canvas');
    canvas.width = 16; canvas.height = 16;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const seen = new WeakSet<HTMLVideoElement>();
    const tick = () => {
      const videos = Array.from(document.querySelectorAll('video')).filter((v) => v.getBoundingClientRect().width > 200);
      const v = videos.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
      if (v) {
        if (!seen.has(v)) { seen.add(v); w.elements += 1; v.addEventListener('emptied', () => { w.reloads += 1; }); }
        const track = (v.srcObject as MediaStream | null)?.getVideoTracks()[0];
        const id = track ? `${track.id}:${track.readyState}` : 'none';
        if (w.tracks[w.tracks.length - 1] !== id) w.tracks.push(id);
        w.frames += 1;
        if (ctx && v.videoWidth > 0) {
          ctx.drawImage(v, 0, 0, 16, 16);
          const d = ctx.getImageData(0, 0, 16, 16).data;
          let sum = 0;
          for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
          if (sum / (d.length / 4) < 30) w.dark += 1;
        } else w.dark += 1;
      } else { w.dark += 1; w.frames += 1; if (w.tracks[w.tracks.length - 1] !== 'gone') w.tracks.push('gone'); }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

const read = (page: Page) => page.evaluate(() => (window as unknown as { cueWatch: Watch }).cueWatch);
const micTrack = (page: Page) => page.evaluate(() => {
  const v = Array.from(document.querySelectorAll('video')).find((e) => (e.srcObject as MediaStream | null)?.getAudioTracks().length);
  const a = (v?.srcObject as MediaStream | null)?.getAudioTracks()[0];
  return a ? `${a.id}:${a.readyState}` : 'none';
});
const playing = () => Array.from(document.querySelectorAll('video')).some((v) => v.readyState >= 2 && v.videoWidth > 0 && !v.paused);

test('turning the mic off and on leaves your camera alone', async ({ page }) => {
  await hostEntersStudio(page);
  await expect.poll(() => page.evaluate(playing), { timeout: 60_000 }).toBe(true);
  await page.waitForTimeout(1500);
  await watchSelfTile(page);
  const mic = page.getByTitle(/^(Mute|Unmute) your mic/);
  for (let i = 0; i < 3; i += 1) {
    await mic.click();
    await expect(page.getByTitle(/^Unmute your mic/)).toBeVisible();
    await page.waitForTimeout(800);
    await mic.click();
    await expect(page.getByTitle(/^Mute your mic/)).toBeVisible();
    await page.waitForTimeout(800);
  }
  // The name pill (owner 2026-12-20): the mic sits right of the name in both states; muted is a plain icon, no red badge.
  await mic.click();
  const pill = page.getByTestId('tile-name').first().locator('..');
  const muted = pill.getByRole('img', { name: 'Muted' });
  await expect(muted).toBeVisible();
  const order = await pill.evaluate((el) => {
    const name = el.querySelector('[data-testid="tile-name"]');
    const icon = el.querySelector('[aria-label="Muted"]');
    return { after: Boolean(name && icon && (name.compareDocumentPosition(icon) & Node.DOCUMENT_POSITION_FOLLOWING)), bg: icon ? getComputedStyle(icon).backgroundColor : '' };
  });
  expect(order.after, 'the muted icon is right of the name').toBe(true);
  expect(order.bg).not.toBe('rgb(255, 59, 31)');
  await mic.click();
  await expect(pill.getByRole('img', { name: /Mic on|Speaking/ })).toBeVisible();

  const w = await read(page);
  expect(w.tracks, 'one camera track, never replaced or ended').toHaveLength(1);
  expect(w.tracks[0]).toMatch(/:live$/);
  expect(w.elements, 'the same video element').toBe(1);
  expect(w.reloads, 'the element never reloaded its picture').toBe(0);
  expect(w.dark, `no black frames (of ${w.frames})`).toBe(0);
});

test('turning the camera off and on leaves your mic alone', async ({ page }) => {
  await hostEntersStudio(page);
  await expect.poll(() => page.evaluate(playing), { timeout: 60_000 }).toBe(true);
  const before = await micTrack(page);
  expect(before).toMatch(/:live$/);
  const cam = page.getByTitle(/^Turn (off|on) your camera/);
  for (let i = 0; i < 3; i += 1) {
    await cam.click();
    await expect(page.getByTitle(/^Turn on your camera/)).toBeVisible();
    await page.waitForTimeout(800);
    await cam.click();
    await expect(page.getByTitle(/^Turn off your camera/)).toBeVisible();
    await expect.poll(() => page.evaluate(playing), { timeout: 20_000 }).toBe(true);
  }
  expect(await micTrack(page), 'the same live mic track').toBe(before);
  await expect(page.getByTitle(/^Mute your mic/)).toBeVisible();
});
