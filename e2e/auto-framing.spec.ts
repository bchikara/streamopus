import { test, expect, type Page } from './support/test';
import { hostEntersStudio, resetSession } from './support/helpers';

/**
 * Live auto-framing (vfx-auto-framing; lib/video/liveFraming.ts, faceTracker.ts), with Chrome's fake camera.
 * Turned on from the camera menu mid-call: the choice is remembered for this camera, the face model comes
 * from Cue's own origin (never Google's bucket or a CDN), the published camera becomes the framing stage's
 * output, and with nobody in the picture (the fake camera shows no face) the whole picture stays in view:
 * framing never crops on a guess. How the crop follows a face is covered by live-framing.check.mjs.
 */

declare global {
  interface Window { __frame: { raw: MediaStreamTrack[]; sent: MediaStreamTrack[] } }
}

async function installSpies(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__frame = { raw: [], sent: [] };
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c?: MediaStreamConstraints) => {
      const s = await gum(c);
      window.__frame.raw.push(...s.getVideoTracks());
      return s;
    };
    const note = (t: MediaStreamTrack | null | undefined) => { if (t && t.kind === 'video') window.__frame.sent.push(t); };
    const replace = RTCRtpSender.prototype.replaceTrack;
    RTCRtpSender.prototype.replaceTrack = function (t: MediaStreamTrack | null) { note(t); return replace.call(this, t); };
    const addTransceiver = RTCPeerConnection.prototype.addTransceiver;
    RTCPeerConnection.prototype.addTransceiver = function (t: MediaStreamTrack | string, init?: RTCRtpTransceiverInit) {
      if (typeof t !== 'string') note(t);
      return addTransceiver.call(this, t, init);
    };
  });
}

/** Size of the published frame vs the raw one, and the mean colour of each (a crop would change the mean). */
async function compare(page: Page): Promise<{ sentIsRaw: boolean; rawMean: number; sentMean: number }> {
  return page.evaluate(async () => {
    const live = (l: MediaStreamTrack[]) => [...l].reverse().find((t) => t.readyState === 'live');
    const raw = live(window.__frame.raw);
    const sent = live(window.__frame.sent);
    const mean = async (t: MediaStreamTrack | undefined) => {
      if (!t) return Number.NaN;
      const v = document.createElement('video');
      v.muted = true;
      v.srcObject = new MediaStream([t]);
      await v.play();
      await new Promise((r) => setTimeout(r, 800));
      const c = document.createElement('canvas');
      c.width = 64; c.height = 36;
      const g = c.getContext('2d');
      if (!g) return Number.NaN;
      g.drawImage(v, 0, 0, 64, 36);
      const d = g.getImageData(0, 0, 64, 36).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
      return sum / (d.length / 4) / 3;
    };
    return { sentIsRaw: !!sent && window.__frame.raw.some((t) => t.id === sent.id), rawMean: await mean(raw), sentMean: await mean(sent) };
  });
}

test.beforeEach(() => resetSession());

test('auto-framing from the camera menu runs on Cue\'s own face model and keeps the picture whole with no face', async ({ page, context }) => {
  test.setTimeout(300_000);
  const outside: string[] = [];
  await context.route(/storage\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com/, (route) => { outside.push(route.request().url()); return route.abort(); });
  const model: Array<{ status: number; corp: string | null }> = [];
  page.on('response', (r) => {
    if (new URL(r.url()).pathname === '/mediapipe/blaze_face_short_range.tflite') model.push({ status: r.status(), corp: r.headers()['cross-origin-resource-policy'] ?? null });
  });
  await installSpies(page);
  await hostEntersStudio(page);
  await expect.poll(() => page.evaluate(() => window.__frame.sent.length), { timeout: 60_000 }).toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Camera settings' }).click();
  const item = page.getByRole('menuitemcheckbox', { name: /Auto-framing/ });
  await expect(item).toHaveAttribute('aria-checked', 'false');
  await item.click();
  await expect(item).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');

  const looks = await page.evaluate(() => JSON.parse(localStorage.getItem('opus_media_settings') ?? '{}').cameraLooks ?? {});
  expect(Object.values(looks).some((l) => (l as { frame?: boolean }).frame === true), JSON.stringify(looks)).toBe(true);

  await expect.poll(() => model.filter((m) => m.status < 400).length, { timeout: 60_000 }).toBeGreaterThan(0);
  expect(model.every((m) => m.corp === 'same-origin'), JSON.stringify(model)).toBe(true);

  await page.waitForTimeout(3000);
  const r = await compare(page);
  expect(r.sentIsRaw, 'the raw camera is still published with auto-framing on').toBe(false);
  expect(Math.abs(r.sentMean - r.rawMean), `no face: the picture stays whole (mean ${r.sentMean.toFixed(1)} vs ${r.rawMean.toFixed(1)})`).toBeLessThan(12);
  expect(outside, outside.join('\n')).toEqual([]);
  await expect(page.getByText(/background effect could not start/i)).toHaveCount(0);
});
