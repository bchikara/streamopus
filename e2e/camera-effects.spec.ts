import { test, expect, type Page } from './support/test';
import { E2E, resetSession, signIn } from './support/helpers';

/**
 * Background effects end to end (lib/video/CameraEffectController.ts), with
 * Chrome's fake camera: strong blur picked in the green room is on the
 * published camera from the first frame, and the local recording holds the
 * processed picture. "Processed" is measured, not assumed: the fake camera's
 * sharp pattern loses most of its edge energy (mean absolute Laplacian of the
 * luma) once the segmenter blurs the background.
 *
 * Spies (added before any page script): every camera track getUserMedia opens
 * (raw), every video track handed to a peer connection (published), and every
 * MediaRecorder with its chunks (recorded).
 */

declare global {
  interface Window {
    __cue: { raw: MediaStreamTrack[]; sent: MediaStreamTrack[]; recorders: Array<{ stream: MediaStream; chunks: Blob[] }> };
  }
}

async function installSpies(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__cue = { raw: [], sent: [], recorders: [] };
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c?: MediaStreamConstraints) => {
      const s = await gum(c);
      window.__cue.raw.push(...s.getVideoTracks());
      return s;
    };
    const noteSent = (t: MediaStreamTrack | null | undefined) => { if (t && t.kind === 'video') window.__cue.sent.push(t); };
    const replace = RTCRtpSender.prototype.replaceTrack;
    RTCRtpSender.prototype.replaceTrack = function (t: MediaStreamTrack | null) { noteSent(t); return replace.call(this, t); };
    const addTransceiver = RTCPeerConnection.prototype.addTransceiver;
    RTCPeerConnection.prototype.addTransceiver = function (t: MediaStreamTrack | string, init?: RTCRtpTransceiverInit) {
      if (typeof t !== 'string') noteSent(t);
      return addTransceiver.call(this, t, init);
    };
    const Base = window.MediaRecorder;
    class SpyRecorder extends Base {
      constructor(stream: MediaStream, options?: MediaRecorderOptions) {
        super(stream, options);
        const entry = { stream, chunks: [] as Blob[] };
        window.__cue.recorders.push(entry);
        this.addEventListener('dataavailable', (e) => { if (e.data.size) entry.chunks.push(e.data); });
      }
    }
    window.MediaRecorder = SpyRecorder;
  });
}

/** Mean absolute Laplacian of a frame's luma: high for the sharp fake camera, low once blurred. */
const SHARPNESS_FN = `
async function sharpnessOf(source) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true;
  if (source instanceof Blob) v.src = URL.createObjectURL(source); else v.srcObject = new MediaStream([source]);
  await v.play();
  await new Promise((r) => setTimeout(r, 1500));
  const w = 320, h = 180, c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.drawImage(v, 0, 0, w, h);
  v.pause();
  const d = g.getImageData(0, 0, w, h).data;
  const y = (x, yy) => { const i = (yy * w + x) * 4; return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; };
  let sum = 0, n = 0;
  for (let yy = 1; yy < h - 1; yy++) for (let x = 1; x < w - 1; x++) {
    sum += Math.abs(4 * y(x, yy) - y(x - 1, yy) - y(x + 1, yy) - y(x, yy - 1) - y(x, yy + 1)); n++;
  }
  return sum / n;
}`;

async function sharpness(page: Page, which: 'raw' | 'sent' | 'recorded'): Promise<number> {
  return page.evaluate(async ([fn, kind]) => {
    // eslint-disable-next-line no-new-func -- the helper is shipped as text so it runs in the page
    const sharpnessOf = new Function(`${fn}; return sharpnessOf;`)() as (s: MediaStreamTrack | Blob) => Promise<number>;
    const live = (list: MediaStreamTrack[]) => [...list].reverse().find((t) => t.readyState === 'live');
    if (kind === 'raw') return sharpnessOf(live(window.__cue.raw)!);
    if (kind === 'sent') return sharpnessOf(live(window.__cue.sent)!);
    const rec = [...window.__cue.recorders].reverse().find((r) => r.stream.getVideoTracks().length > 0 && r.chunks.length > 0);
    return sharpnessOf(new Blob(rec!.chunks, { type: rec!.chunks[0].type }));
  }, [SHARPNESS_FN, which] as const);
}

test.beforeEach(() => resetSession());

// @needs-gpu: the blur runs MediaPipe with the GPU delegate (lib/video/CameraEffectController.ts). On CI's
// 2-CPU runner without a GPU it runs on software WebGL and starves the page: in run 47008595550 a click
// took 128-229 s and a 4 s wait 11 s, and the test ran out of 10 minutes twice. Runs on the dev Macs.
test('blur from the green room is on the published camera and in the local recording @needs-gpu', async ({ page }) => {
  test.setTimeout(600_000);
  await installSpies(page);
  await signIn(page);
  await page.goto(`/studio/${E2E.sessionId}`);

  // Green room: strong blur from Effects.
  await page.getByRole('button', { name: /^Effects$/ }).click({ timeout: 120_000 });
  await page.getByRole('button', { name: 'Strong', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('opus_media_settings') ?? '{}').videoEffect?.type)).toBe('blur');

  await page.getByRole('button', { name: /Enter studio/i }).click({ timeout: 120_000 });
  await expect(page.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 120_000 });

  // The published track is the processor's output, never the raw camera.
  await expect.poll(() => page.evaluate(() => window.__cue.sent.length), { timeout: 60_000 }).toBeGreaterThan(0);
  const firstSentIsRaw = await page.evaluate(() => window.__cue.raw.some((t) => t.id === window.__cue.sent[0].id));
  expect(firstSentIsRaw, 'the raw camera was published before the effect').toBe(false);
  // MediaPipe needs a moment on the first frames.
  await page.waitForTimeout(4000);
  const raw = await sharpness(page, 'raw');
  const sent = await sharpness(page, 'sent');
  expect(sent, `published ${sent.toFixed(2)} vs raw ${raw.toFixed(2)}`).toBeLessThan(raw * 0.6);

  // A few seconds of recording: the recorder got processed frames.
  await page.getByRole('button', { name: /^Record$/ }).click();
  await expect(page.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  // Switching blur strength mid-take keeps the same track: the recorder must not open a new segment.
  const recordersBefore = await page.evaluate(() => window.__cue.recorders.length);
  await page.getByRole('button', { name: 'Camera settings' }).click();
  await page.getByRole('menuitem', { name: /Backgrounds and effects/ }).click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(5000);
  await page.getByRole('button', { name: /^Stop/ }).first().click();
  await expect.poll(() => page.evaluate(() => window.__cue.recorders.some((r) => r.stream.getVideoTracks().length > 0 && r.chunks.length > 0)), { timeout: 30_000 }).toBe(true);
  expect(await page.evaluate(() => window.__cue.recorders.length), 'changing blur strength rotated the recorder').toBe(recordersBefore);

  const recorded = await sharpness(page, 'recorded');
  expect(recorded, `recorded ${recorded.toFixed(2)} vs raw ${raw.toFixed(2)}`).toBeLessThan(raw * 0.7);
});

// Offline / no Google (vfx-bg-blur-virtual): every request leaving this machine is refused, as on a local
// network with no internet. Blur must still start, from the models and WASM Cue serves itself
// (frontend/public/mediapipe), and the page must not even try Google's model bucket or a CDN.
test('blur works with every outside request blocked, from Cue\'s own model files @needs-gpu', async ({ page, context }) => {
  test.setTimeout(600_000);
  const outside: string[] = [];
  const local = /^(localhost|127\.0\.0\.1|\[::1\]|[\w.-]+\.localhost)$/;
  await context.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    if (local.test(host)) return route.continue();
    outside.push(route.request().url());
    return route.abort('internetdisconnected');
  });
  const own: Array<{ url: string; status: number; corp: string | null }> = [];
  page.on('response', (r) => {
    if (new URL(r.url()).pathname.startsWith('/mediapipe/')) own.push({ url: r.url(), status: r.status(), corp: r.headers()['cross-origin-resource-policy'] ?? null });
  });
  await installSpies(page);
  await signIn(page);
  await page.goto(`/studio/${E2E.sessionId}`);

  await page.getByRole('button', { name: /^Effects$/ }).click({ timeout: 120_000 });
  await page.getByRole('button', { name: 'Strong', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Enter studio/i }).click({ timeout: 120_000 });
  await expect(page.getByRole('tab', { name: 'People' })).toBeVisible({ timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => window.__cue.sent.length), { timeout: 60_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(4000);

  // Started from Cue's own files: the model and the WASM runtime came from /mediapipe, same-origin only.
  await expect.poll(() => own.filter((r) => /selfie_segmenter\.tflite$/.test(r.url) && r.status < 400).length, { timeout: 60_000 }).toBeGreaterThan(0);
  expect(own.some((r) => /tasks-vision-[\d.]+\/vision_wasm_(nosimd_)?internal\.wasm$/.test(r.url) && r.status < 400), JSON.stringify(own)).toBe(true);
  expect(own.every((r) => r.corp === 'same-origin'), JSON.stringify(own)).toBe(true);
  // Nothing tried Google's model bucket or a CDN, and no effect fell back to the plain camera.
  const google = outside.filter((u) => /storage\.googleapis\.com|mediapipe|jsdelivr\.net|unpkg\.com/.test(u));
  expect(google, google.join('\n')).toEqual([]);
  await expect(page.getByText(/background effect could not start/i)).toHaveCount(0);
  const raw = await sharpness(page, 'raw');
  const sent = await sharpness(page, 'sent');
  expect(sent, `published ${sent.toFixed(2)} vs raw ${raw.toFixed(2)}`).toBeLessThan(raw * 0.6);
});
