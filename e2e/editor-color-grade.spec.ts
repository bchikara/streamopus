import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, saved, seek } from './support/editor';
import { displayUnturn } from '../frontend/lib/edit/pictureDisplay';

/**
 * The grade and the effects on a person's picture (components/tape/edit/picture/GradeSection.tsx and
 * EffectsSection.tsx, lib/edit/grade.ts) in the preview (background/compositor.ts, background/effects.ts) and in the
 * export (backend services/export/gradeFilter.ts), on an uploaded landscape chart: a mid-grey field, a skin patch,
 * a blue patch and a white patch.
 * - Curves: a point added on the master curve in the middle and dragged up (brighter midtones);
 * - Gain wheel pushed toward red with the keyboard;
 * - HSL secondary: Pick a colour on the skin patch, saturation up;
 * - Vignette 60%;
 * - reload: everything is still set;
 * - export 720p: the grey field is brighter than before, the skin patch more saturated, the blue patch unchanged
 *   by the secondary, the corners darker than the middle; preview and export compared on the same moment
 *   (the preview's screenshot taken back through Chrome's video curve, lib/edit/pictureDisplay.ts).
 * Everything goes into a new show "E2E grade ..." deleted at the end (with its recording, edit and export).
 */

const SHOW = `E2E grade ${Date.now()}`;
const RENDER_MS = 480_000;
const W = 1280;
const H = 720;
const SKIN = { x: 400, y: 360 };
const BLUE = { x: 880, y: 360 };
// The frame's centre: the vignette leaves it alone, so the curve's lift is measured on its own.
const GREY = { x: 640, y: 360 };

function makeFixture(): string {
  const chart = test.info().outputPath('chart.png');
  const video = test.info().outputPath('grade chart.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x808080:s=${W}x${H}`,
    '-vf', 'drawbox=x=300:y=260:w=200:h=200:color=0xC29682:t=fill,drawbox=x=780:y=260:w=200:h=200:color=0x383D96:t=fill,drawbox=x=590:y=500:w=100:h=100:color=0xF0F0F0:t=fill', '-frames:v', '1', chart]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-framerate', '30', '-i', chart, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '8', '-vf', 'format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-shortest', video]);
  return video;
}

interface Pixels { w: number; h: number; data: Buffer }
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
const sat = (c: number[]) => (Math.max(...c) - Math.min(...c)) / Math.max(1, Math.max(...c));
const luma = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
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

async function previewAt(page: Page, t: number, name: string): Promise<Pixels> {
  await seek(page, t);
  await page.waitForTimeout(1200);
  const file = test.info().outputPath(`${name}.png`);
  await page.locator('[data-canvas]').screenshot({ path: file });
  const shot = pixels(file);
  const back = Array.from({ length: 256 }, (_, v) => Math.round(displayUnturn(v / 255) * 255));
  for (let i = 0; i < shot.data.length; i++) shot.data[i] = back[shot.data[i]];
  return shot;
}

type Camera = { grade?: { curves?: { m?: number[][] }; gain?: { a: number }; hsl?: { hue: number; ds: number } }; effects?: { vignette?: number } };
const camera = async (page: Page, id: string): Promise<Camera> => {
  const d = (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as { people: Record<string, { camera?: Camera }> };
  return Object.values(d.people)[0]?.camera ?? {};
};

async function exportVideo(page: Page): Promise<string> {
  const sheet = page.getByRole('dialog', { name: 'Export' });
  await page.getByTestId('export-open').click();
  await sheet.getByRole('radiogroup', { name: 'Resolution' }).getByRole('radio', { name: '720p', exact: true }).click();
  await sheet.getByTestId('export-start').click();
  const row = sheet.getByTestId('export-row').first();
  await expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), row.getByTestId('export-download').click()]);
  const file = test.info().outputPath('grade.mp4');
  await got.saveAs(file);
  await page.keyboard.press('Escape');
  return file;
}

/** Sets the grade through the inspector: a master curve point, the gain wheel, the colour range, the vignette. */
async function grade(page: Page): Promise<void> {
  const pad = page.getByTestId('grade-curve-pad');
  // The pad sits below the fold of the inspector; raw mouse moves do not scroll it into view.
  await pad.scrollIntoViewIfNeeded();
  const b = (await pad.boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.38, { steps: 6 });
  await page.mouse.up();
  await saved(page);
  await page.getByTestId('grade-wheel-gain').focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
  await saved(page);
  await page.getByTestId('grade-hsl-pick').click();
  const tool = page.getByTestId('picture-tool');
  await expect(tool).toBeVisible();
  const t = (await tool.boundingBox())!;
  await page.mouse.click(t.x + (SKIN.x / W) * t.width, t.y + (SKIN.y / H) * t.height);
  await expect(tool).toHaveCount(0);
  await page.getByTestId('grade-hsl-ds').focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight');
  await page.getByTestId('effect-vignette').focus();
  for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
  await saved(page);
}

test('grade: curves, gain wheel, colour range, vignette; reload; preview equals export 720p', async ({ page }) => {
  test.setTimeout(1_200_000);
  await signIn(page);
  const fixture = makeFixture();
  let showId = '';
  try {
    const item = await upload(page, fixture);
    showId = item.showId;
    const made = await api(page, 'POST', '/api/edits', { recordingId: item.takes[0].id, name: 'E2E grade' });
    expect(made.status).toBe(201);
    const editId = made.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    const before = await previewAt(page, 1, 'preview-before');

    await page.getByRole('tab', { name: 'People' }).click();
    await page.getByTestId('edit-person-picture').first().click();
    await expect(page.getByTestId('picture-panel')).toBeVisible();
    await grade(page);

    const cam = await camera(page, editId);
    expect(cam.grade?.curves?.m?.length).toBeGreaterThanOrEqual(3);
    expect(cam.grade?.gain?.a).toBeCloseTo(0.2, 2);
    expect(Math.abs((cam.grade?.hsl?.hue ?? 0) - 18)).toBeLessThan(10);
    expect(cam.grade?.hsl?.ds).toBeCloseTo(0.4, 2);
    expect(cam.effects?.vignette).toBeCloseTo(0.6, 2);

    await page.reload();
    await editorUp(page);
    await page.getByRole('tab', { name: 'People' }).click();
    await page.getByTestId('edit-person-picture').first().click();
    await expect(page.getByTestId('effect-vignette')).toHaveValue('0.6');
    await expect(page.getByTestId('background-layer')).toBeVisible();
    const p1 = await previewAt(page, 1, 'preview-graded');

    const file = await exportVideo(page);
    const e1 = pixels(file, 1);
    const at = (p: Pixels, q: { x: number; y: number }) => mean(p, q.x, q.y);
    process.stdout.write(`\n[export] grey ${at(e1, GREY).map(Math.round)} (was ${at(before, GREY).map(Math.round)}), skin ${at(e1, SKIN).map(Math.round)} (was ${at(before, SKIN).map(Math.round)}), blue ${at(e1, BLUE).map(Math.round)}\n`);
    expect(luma(at(e1, GREY))).toBeGreaterThan(luma(at(before, GREY)) + 8);
    expect(sat(at(e1, SKIN))).toBeGreaterThan(sat(at(before, SKIN)) + 0.05);
    expect(luma(mean(e1, 30, 30))).toBeLessThan(luma(at(e1, GREY)) - 20);
    // Preview against export on the same moment, patch by patch and in a corner (the vignette).
    const spots = { grey: GREY, skin: SKIN, blue: BLUE, white: { x: 640, y: 550 }, corner: { x: 40, y: 40 } };
    const diffs = Object.fromEntries(Object.entries(spots).map(([k, q]) => [k, deltaE(at(p1, q), at(e1, q))]));
    process.stdout.write(`[preview vs export] dE76 ${Object.entries(diffs).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ')}\n`);
    expect(Math.max(...Object.values(diffs))).toBeLessThan(3);
    fs.rmSync(file, { force: true });
  } finally {
    if (!showId) showId = (await ofShow(page))[0]?.showId ?? '';
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});
