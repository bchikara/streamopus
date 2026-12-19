import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, saved, seek, selectRange, unturnTable } from './support/editor';

/**
 * A person's picture in the editor (components/tape/edit/picture/, lib/edit/picture.ts) and in the
 * export (backend services/export/pictureFilter.ts), on an uploaded phone video that is sideways
 * and orange (a warm webcam): the picture is an upright chart, stored turned a quarter left, with an
 * orange cast, a near-white square in the middle and a red square left of it.
 * - White balance by clicking the white square in the preview: it turns neutral in the preview;
 * - exposure up with the slider; turn right (upright again);
 * - a punch-in on a selected range (2 s to 5 s);
 * - reload: everything is still set;
 * - export 720p: the white square is neutral, the red square is where an upright picture has it,
 *   the punch-in pushes in by its amount; preview and export compared on the same moments (the preview's
 *   screenshot taken back through the browser's measured video curve, lib/edit/videoTurn.ts, to the file's values).
 * Everything goes into a new show "E2E picture ..." deleted at the end (with its recording, edit and export).
 */

const SHOW = `E2E picture ${Date.now()}`;
const RENDER_MS = 480_000;
const W = 1280;
const H = 720;

function makeFixture(): string {
  const upright = test.info().outputPath('upright.png');
  const video = test.info().outputPath('sideways phone.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x96785A:s=720x1280',
    '-vf', 'drawbox=x=210:y=490:w=300:h=300:color=0xE6BE8C:t=fill,drawbox=x=100:y=590:w=100:h=100:color=0xC81E1E:t=fill', '-frames:v', '1', upright]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-framerate', '30', '-i', upright, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '10', '-vf', 'transpose=cclock,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-shortest', video]);
  return video;
}

interface Pixels { w: number; h: number; data: Buffer }
/** Decodes a PNG or one video frame to RGB (BT.709, exact rounding), scaled to W x H. */
function pixels(file: string, at?: number): Pixels {
  const seekArgs = at === undefined ? [] : ['-ss', String(at)];
  const data = execFileSync('ffmpeg', ['-v', 'error', ...seekArgs, '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H}:in_color_matrix=bt709:out_range=pc:flags=accurate_rnd+full_chroma_int,format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
  return { w: W, h: H, data };
}
function mean(p: Pixels, x: number, y: number, r = 8): [number, number, number] {
  const s = [0, 0, 0];
  let n = 0;
  for (let j = y - r; j <= y + r; j++) for (let i = x - r; i <= x + r; i++) { const o = (j * p.w + i) * 3; s[0] += p.data[o]; s[1] += p.data[o + 1]; s[2] += p.data[o + 2]; n++; }
  return s.map((v) => v / n) as [number, number, number];
}
/** How wide the bright, neutral square is along the middle row, as a share of the width. */
function whiteWidth(p: Pixels): number {
  const y = Math.round(p.h / 2);
  let count = 0;
  for (let x = 0; x < p.w; x++) { const o = (y * p.w + x) * 3; if (Math.min(p.data[o], p.data[o + 1], p.data[o + 2]) > 180) count++; }
  return count / p.w;
}
const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
function deltaE(a: number[], b: number[]): number {
  const lab = (rgb: number[]) => {
    const [r, g, bl] = rgb.map(lin);
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const X = f((0.4124 * r + 0.3576 * g + 0.1805 * bl) / 0.95047); const Y = f(0.2126 * r + 0.7152 * g + 0.0722 * bl); const Z = f((0.0193 * r + 0.1192 * g + 0.9505 * bl) / 1.08883);
    return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
  };
  const p = lab(a); const q = lab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

interface Item { key: string; name: string; showId: string; showName: string; takes: Array<{ id: string; prep?: { state: string; editable: boolean } }> }
const ofShow = async (page: Page): Promise<Item[]> => (((await api(page, 'GET', '/api/library')).body as unknown as { items?: Item[] }).items ?? []).filter((i) => i.showName === SHOW);

async function upload(page: Page, file: string): Promise<Item> {
  await page.goto('/dashboard/library');
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add recordings' });
  await dialog.getByLabel('Show').selectOption({ label: 'New show…' });
  await dialog.getByLabel('Name of the new show').fill(SHOW);
  await dialog.locator('input[type=file]').setInputFiles([file]);
  await dialog.getByRole('button', { name: /^Add 1 file/ }).click();
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 180_000 });
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect.poll(async () => (await ofShow(page))[0]?.takes[0]?.prep?.editable ?? false, { timeout: 300_000, intervals: [2000] }).toBe(true);
  return (await ofShow(page))[0];
}

/** The preview canvas as pixels (a screenshot, scaled to W x H). */
async function previewAt(page: Page, t: number, name: string): Promise<Pixels> {
  await seek(page, t);
  await page.waitForTimeout(900);
  const file = test.info().outputPath(`${name}.png`);
  await page.locator('[data-canvas]').screenshot({ path: file });
  // The browser may draw video through a curve of its own (macOS Chrome: BT.709 to sRGB; Linux: none), as the editor
  // measured it; back to the file's own values, like the export's frames here.
  const shot = pixels(file);
  const back = await unturnTable(page);
  for (let i = 0; i < shot.data.length; i++) shot.data[i] = back[shot.data[i]];
  return shot;
}

const doc = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as { people: Record<string, { camera?: { wb?: number[]; exposure?: number; rotate?: number } }>; zooms?: Array<{ start: number; end: number; scale: number }> };

async function exportVideo(page: Page): Promise<string> {
  const sheet = page.getByRole('dialog', { name: 'Export' });
  await page.getByTestId('export-open').click();
  await sheet.getByRole('radiogroup', { name: 'Resolution' }).getByRole('radio', { name: '720p', exact: true }).click();
  await sheet.getByTestId('export-start').click();
  const row = sheet.getByTestId('export-row').first();
  await expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), row.getByTestId('export-download').click()]);
  const file = test.info().outputPath('picture.mp4');
  await got.saveAs(file);
  await page.keyboard.press('Escape');
  return file;
}

test('picture: white balance by clicking, exposure, turn an upload upright, punch-in, reload, export 720p', async ({ page }) => {
  test.setTimeout(1_200_000);
  await signIn(page);
  const fixture = makeFixture();
  let showId = '';
  try {
    const item = await upload(page, fixture);
    showId = item.showId;
    const made = await api(page, 'POST', '/api/edits', { recordingId: item.takes[0].id, name: 'E2E picture' });
    expect(made.status).toBe(201);
    const editId = made.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    const before = await previewAt(page, 1, 'preview-before');
    const orange = mean(before, W / 2, H / 2);
    expect(orange[0] - orange[2]).toBeGreaterThan(60);

    // Open the person's picture from People.
    await page.getByRole('tab', { name: 'People' }).click();
    await page.getByTestId('edit-person-picture').first().click();
    await expect(page.getByTestId('picture-panel')).toBeVisible();

    // White balance: click the white square in the middle of the tile.
    await page.getByTestId('picture-white').click();
    const tool = page.getByTestId('picture-tool');
    await expect(tool).toBeVisible();
    const box = (await tool.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(tool).toHaveCount(0);
    await saved(page);
    const personId = Object.keys((await doc(page, editId)).people)[0];
    expect((await doc(page, editId)).people[personId].camera?.wb).toHaveLength(3);
    const balanced = mean(await previewAt(page, 1, 'preview-balanced'), W / 2, H / 2);
    process.stdout.write(`\n[preview] white square before ${orange.map(Math.round)} after white balance ${balanced.map(Math.round)}\n`);
    expect(Math.max(...balanced) - Math.min(...balanced)).toBeLessThan(10);

    // Exposure up (ten steps of 0.05), then turn right.
    await page.getByTestId('picture-exposure').focus();
    for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
    await page.getByTestId('picture-turn-right').click();
    await saved(page);
    const cam = (await doc(page, editId)).people[personId].camera!;
    expect(cam.exposure).toBeCloseTo(0.5, 2);
    expect(cam.rotate).toBe(90);

    // A punch-in on 2 s to 5 s.
    await selectRange(page, 2, 5);
    await page.getByTestId('picture-punch-add').click();
    await saved(page);
    const zooms = (await doc(page, editId)).zooms ?? [];
    expect(zooms).toHaveLength(1);
    expect(Math.abs(zooms[0].start - 2)).toBeLessThan(0.15);
    expect(Math.abs(zooms[0].end - 5)).toBeLessThan(0.15);
    await expect(page.getByTestId('edit-punch-block')).toHaveCount(1);

    // Reload: still set, and shown so.
    await page.reload();
    await editorUp(page);
    await page.getByRole('tab', { name: 'People' }).click();
    await page.getByTestId('edit-person-picture').first().click();
    await expect(page.getByTestId('picture-exposure')).toHaveValue('0.5');
    await expect(page.getByTestId('picture-panel')).toContainText('Turned 90°');
    await expect(page.getByTestId('picture-punch')).toHaveCount(1);
    const p1 = await previewAt(page, 1, 'preview-1s');
    const p35 = await previewAt(page, 3.5, 'preview-3.5s');

    // Export and compare.
    const file = await exportVideo(page);
    const e1 = pixels(file, 1);
    const e35 = pixels(file, 3.5);
    const white = mean(e1, W / 2, H / 2);
    // Upright: the red square sits left of the middle (upright x 150, y 640 -> 267, 360 on the 16:9 canvas).
    const red = mean(e1, 267, 360);
    process.stdout.write(`[export] white ${white.map(Math.round)} red ${red.map(Math.round)}\n`);
    expect(Math.max(...white) - Math.min(...white)).toBeLessThan(10);
    expect(red[0] - red[1]).toBeGreaterThan(60);
    const ratio = whiteWidth(e35) / whiteWidth(e1);
    process.stdout.write(`[export] punch-in: white square ${(whiteWidth(e1) * W).toFixed(0)} px at 1 s, ${(whiteWidth(e35) * W).toFixed(0)} px at 3.5 s (x${ratio.toFixed(3)}, asked 1.3)\n`);
    expect(Math.abs(ratio - 1.3)).toBeLessThan(0.03);
    // Preview against export on the same moments (both scaled to 1280 x 720).
    const edge = [Math.abs(whiteWidth(p1) - whiteWidth(e1)) * W, Math.abs(whiteWidth(p35) - whiteWidth(e35)) * W];
    const dWhite = deltaE(mean(p1, W / 2, H / 2), white);
    const dBg = deltaE(mean(p1, 60, 60), mean(e1, 60, 60));
    const dRed = deltaE(mean(p1, 267, 360), red);
    process.stdout.write(`[preview vs export] white square width differs ${edge.map((v) => v.toFixed(1)).join(' / ')} px; dE76 white ${dWhite.toFixed(2)}, background ${dBg.toFixed(2)}, red ${dRed.toFixed(2)}\n`);
    expect(Math.max(...edge)).toBeLessThan(6);
    expect(Math.max(dWhite, dBg, dRed)).toBeLessThan(3);
    fs.rmSync(file, { force: true });
  } finally {
    if (!showId) showId = (await ofShow(page))[0]?.showId ?? '';
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});

/**
 * A camera recorded as WebM (a take joined by copy stays WebM): the preview's filter must use the curve this browser
 * shows that codec with (lib/edit/videoTurn.ts: on macOS VP9 is turned like H.264, VP8 is not; Linux turns neither).
 * The white-balanced preview must come out neutral; with the H.264 curve on a VP8 tile it is off by about 11 levels.
 */
for (const codec of ['vp9', 'vp8'] as const) {
  test(`picture: white balance on a ${codec.toUpperCase()} WebM camera uses that codec's curve`, async ({ page }) => {
    test.setTimeout(600_000);
    await signIn(page);
    const upright = test.info().outputPath('upright.png');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x96785A:s=1280x720',
      '-vf', 'drawbox=x=490:y=210:w=300:h=300:color=0xE6BE8C:t=fill', '-frames:v', '1', upright]);
    const file = test.info().outputPath(`camera ${codec}.webm`);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-framerate', '30', '-i', upright, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '6',
      '-vf', 'scale=out_color_matrix=bt601:out_range=tv,format=yuv420p', '-c:v', codec === 'vp9' ? 'libvpx-vp9' : 'libvpx', '-b:v', '1M', '-g', '30', '-deadline', 'realtime', '-cpu-used', '8',
      '-colorspace', 'smpte170m', '-color_range', 'tv', '-c:a', 'libopus', '-shortest', file]);
    let showId = '';
    try {
      const item = await upload(page, file);
      showId = item.showId;
      const made = await api(page, 'POST', '/api/edits', { recordingId: item.takes[0].id, name: `E2E picture ${codec}` });
      expect(made.status).toBe(201);
      await page.goto(`/dashboard/edit/${made.body!.edit!.id}`);
      await editorUp(page);
      await expect(page.locator('[data-video-kind]').first()).toHaveAttribute('data-video-kind', codec);
      const before = mean(await previewAt(page, 1, `preview-${codec}-before`), W / 2, H / 2);
      expect(before[0] - before[2]).toBeGreaterThan(60);
      await page.getByRole('tab', { name: 'People' }).click();
      await page.getByTestId('edit-person-picture').first().click();
      await page.getByTestId('picture-white').click();
      const tool = page.getByTestId('picture-tool');
      const box = (await tool.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(tool).toHaveCount(0);
      await saved(page);
      const balanced = mean(await previewAt(page, 1, `preview-${codec}-balanced`), W / 2, H / 2);
      const curve = await page.evaluate((k) => document.documentElement.getAttribute(`data-video-turn-${k}-source`), codec);
      process.stdout.write(`\n[preview ${codec}, curve ${curve}] white square before ${before.map(Math.round)} after white balance ${balanced.map(Math.round)}\n`);
      expect(Math.max(...balanced) - Math.min(...balanced)).toBeLessThan(10);
    } finally {
      if (!showId) showId = (await ofShow(page))[0]?.showId ?? '';
      if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
    }
  });
}
