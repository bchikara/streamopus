import { test, expect, type Page } from './support/test';
import { E2E, mongo, resetSession, signIn } from './support/helpers';

/**
 * Studio camera colour, looks and touch up (vfx-filters-luts-beauty; lib/video/GradedProcessor.ts), with
 * Chrome's fake camera. Picked in the green room's Effects: the published camera is the graded one from the
 * first frame (never the raw camera), measurably brighter than the raw one, and the choice is remembered for
 * this camera on this device. A .cube import goes through the editor's look library: a good file becomes a
 * look you can pick, a bad one is refused with one line. Measured, not assumed: Chrome's fake camera is a
 * green field with a lime shape (no red or blue for warmth to move), so the check is the mean of the green
 * channel, which Brightness lifts in the midtones.
 */

declare global {
  interface Window { __look: { raw: MediaStreamTrack[]; sent: MediaStreamTrack[] } }
}

async function installSpies(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__look = { raw: [], sent: [] };
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c?: MediaStreamConstraints) => {
      const s = await gum(c);
      window.__look.raw.push(...s.getVideoTracks());
      return s;
    };
    const note = (t: MediaStreamTrack | null | undefined) => { if (t && t.kind === 'video') window.__look.sent.push(t); };
    const replace = RTCRtpSender.prototype.replaceTrack;
    RTCRtpSender.prototype.replaceTrack = function (t: MediaStreamTrack | null) { note(t); return replace.call(this, t); };
    const addTransceiver = RTCPeerConnection.prototype.addTransceiver;
    RTCPeerConnection.prototype.addTransceiver = function (t: MediaStreamTrack | string, init?: RTCRtpTransceiverInit) {
      if (typeof t !== 'string') note(t);
      return addTransceiver.call(this, t, init);
    };
  });
}

/** Mean green of a live track's frame, 0..255. */
async function greenOf(page: Page, which: 'raw' | 'sent'): Promise<number> {
  return page.evaluate(async (kind) => {
    const list = kind === 'raw' ? window.__look.raw : window.__look.sent;
    const track = [...list].reverse().find((t) => t.readyState === 'live');
    if (!track) return Number.NaN;
    const v = document.createElement('video');
    v.muted = true;
    v.srcObject = new MediaStream([track]);
    await v.play();
    await new Promise((r) => setTimeout(r, 1200));
    const c = document.createElement('canvas');
    c.width = 160; c.height = 90;
    const g = c.getContext('2d');
    if (!g) return Number.NaN;
    g.drawImage(v, 0, 0, 160, 90);
    v.pause();
    const d = g.getImageData(0, 0, 160, 90).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i + 1];
    return sum / (d.length / 4);
  }, which);
}

const CUBE = ['TITLE "E2E warm"', 'LUT_3D_SIZE 2', '0 0 0', '1 0 0', '0 1 0', '1 1 0', '0 0 0.8', '1 0 0.8', '0 1 0.8', '1 1 0.8', ''].join('\n');

// Looks imported by an earlier run of this spec are removed first, so the import below is the only "E2E warm".
test.beforeEach(() => { resetSession(); mongo(`db.lookfiles.deleteMany({name:/^E2E warm/})`); });
test.afterAll(() => { mongo(`db.lookfiles.deleteMany({name:/^E2E warm/})`); });

test('a warm look picked in the green room is on the published camera and remembered for this camera', async ({ page }) => {
  test.setTimeout(300_000);
  await installSpies(page);
  await signIn(page);
  await page.goto(`/studio/${E2E.sessionId}`);

  await page.getByRole('button', { name: /^Effects$/ }).click({ timeout: 120_000 });
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Colour and look' })).toBeVisible();

  // A file that is not a LUT is refused with one line; a real .cube becomes a look to pick.
  const picker = dialog.getByLabel('Import a .cube look');
  await picker.setInputFiles({ name: 'notes.cube', mimeType: 'text/plain', buffer: Buffer.from('hello world\n') });
  await expect(dialog.getByRole('alert')).toBeVisible({ timeout: 20_000 });
  await picker.setInputFiles({ name: 'E2E warm.cube', mimeType: 'text/plain', buffer: Buffer.from(CUBE) });
  await expect(dialog.getByRole('radio', { name: 'E2E warm' })).toHaveAttribute('aria-checked', 'true', { timeout: 20_000 });

  await dialog.getByRole('radio', { name: 'Warm', exact: true }).click();
  await dialog.getByRole('slider', { name: /Warmth/ }).fill('0.8');
  await dialog.getByRole('slider', { name: /Brightness/ }).fill('0.8');
  await dialog.getByRole('slider', { name: /Touch up/ }).fill('0.5');
  await page.keyboard.press('Escape');

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('opus_media_settings') ?? '{}').cameraLooks ?? {});
  const entries = Object.values(saved) as Array<{ warmth: number; lookId: string; smooth: number }>;
  expect(entries.some((l) => l.warmth === 0.8 && l.lookId === 'warm' && l.smooth === 0.5 && (l as { brightness?: number }).brightness === 0.8), JSON.stringify(saved)).toBe(true);

  await page.getByRole('button', { name: /Enter studio/i }).click({ timeout: 120_000 });
  await expect(page.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => window.__look.sent.length), { timeout: 60_000 }).toBeGreaterThan(0);
  const firstSentIsRaw = await page.evaluate(() => window.__look.raw.some((t) => t.id === window.__look.sent[0].id));
  expect(firstSentIsRaw, 'the raw camera was published before the look').toBe(false);

  await page.waitForTimeout(2000);
  const raw = await greenOf(page, 'raw');
  const sent = await greenOf(page, 'sent');
  expect(sent, `published green ${sent.toFixed(1)} vs raw ${raw.toFixed(1)}`).toBeGreaterThan(raw + 15);

  // After a reload the same camera opens with the same look.
  await page.reload();
  const again = await page.evaluate(() => JSON.parse(localStorage.getItem('opus_media_settings') ?? '{}').cameraLooks ?? {});
  expect(JSON.stringify(again)).toBe(JSON.stringify(saved));
});
