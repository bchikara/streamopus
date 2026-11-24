import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, saved, seek } from './support/editor';
import { displayUnturn } from '../frontend/lib/edit/pictureDisplay';
import { applyLook, builtinLut, lutFrom, type Lut } from '../frontend/lib/edit/looks';

/**
 * Looks on a person's camera in the editor (components/tape/edit/picture/LookSection.tsx, lib/edit/looks.ts) and
 * in the export (backend services/export/lookFilter.ts, lut3d), on an uploaded colour chart (skin, sky, foliage,
 * red, white, mid grey on dark grey):
 * - the Look row shows thumbnails; Film at 60% (Intensity by keyboard); the preview's patches move as the maths says;
 * - Import .cube: a bad file is refused with a reason; a generated teal-and-orange 17-point LUT is read and chosen;
 * - reload: the look and its intensity are still set;
 * - export 720p: each patch against the shared maths and against the preview (dE76 on the file's values, the
 *   preview's screenshot taken back through Chrome's video curve, lib/edit/pictureDisplay.ts).
 * Everything goes into a new show "E2E looks ..." deleted at the end, and the imported look is removed after it.
 */

const SHOW = `E2E looks ${Date.now()}`;
const RENDER_MS = 480_000;
const W = 1280;
const H = 720;
/** Patch colours (sRGB 8-bit) and their centres on the 1280x720 frame. */
const PATCHES: Array<{ name: string; rgb: [number, number, number]; x: number; y: number }> = [
  { name: 'skin', rgb: [194, 150, 130], x: 240, y: 220 }, { name: 'sky', rgb: [98, 122, 157], x: 640, y: 220 }, { name: 'foliage', rgb: [87, 108, 67], x: 1040, y: 220 },
  { name: 'red', rgb: [175, 54, 60], x: 240, y: 500 }, { name: 'white', rgb: [243, 243, 242], x: 640, y: 500 }, { name: 'grey', rgb: [122, 122, 121], x: 1040, y: 500 },
];
const hex = (c: number[]) => `0x${c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;

function makeFixture(): string {
  const video = test.info().outputPath('chart.mp4');
  const boxes = PATCHES.map((p) => `drawbox=x=${p.x - 120}:y=${p.y - 90}:w=240:h=180:color=${hex(p.rgb)}:t=fill`).join(',');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x303030:s=${W}x${H}:r=30`, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '6', '-vf', `${boxes},format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-c:a', 'aac', '-shortest', video]);
  return video;
}

function makeCube(): { file: string; lut: Lut } {
  const lut = lutFrom(17, ([r, g, b]) => {
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return [r + 0.06 * (y - 0.45), g + 0.01, b - 0.07 * (y - 0.45)];
  });
  const rows: string[] = [];
  for (let i = 0; i < lut.data.length; i += 3) rows.push(`${lut.data[i].toFixed(6)} ${lut.data[i + 1].toFixed(6)} ${lut.data[i + 2].toFixed(6)}`);
  const file = test.info().outputPath('Teal Orange.cube');
  fs.writeFileSync(file, `# e2e\nTITLE "Teal Orange"\nLUT_3D_SIZE 17\n${rows.join('\n')}\n`);
  return { file, lut };
}

interface Pixels { data: Buffer }
function pixels(file: string, at?: number): Pixels {
  const seekArgs = at === undefined ? [] : ['-ss', String(at)];
  return { data: execFileSync('ffmpeg', ['-v', 'error', ...seekArgs, '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H}:in_color_matrix=bt709:out_range=pc:flags=accurate_rnd+full_chroma_int,format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 }) };
}
function mean(p: Pixels, x: number, y: number, r = 10): number[] {
  const s = [0, 0, 0];
  let n = 0;
  for (let j = y - r; j <= y + r; j++) for (let i = x - r; i <= x + r; i++) { const o = (j * W + i) * 3; s[0] += p.data[o]; s[1] += p.data[o + 1]; s[2] += p.data[o + 2]; n++; }
  return s.map((v) => v / n);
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

interface Item { name: string; showId: string; showName: string; takes: Array<{ id: string; prep?: { state: string; editable: boolean } }> }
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

/** The preview as the file's own values (screenshot back through Chrome's video curve). */
async function previewAt(page: Page, t: number, name: string): Promise<Pixels> {
  await seek(page, t);
  await page.waitForTimeout(900);
  const file = test.info().outputPath(`${name}.png`);
  await page.locator('[data-canvas]').screenshot({ path: file });
  const shot = pixels(file);
  const back = Array.from({ length: 256 }, (_, v) => Math.round(displayUnturn(v / 255) * 255));
  for (let i = 0; i < shot.data.length; i++) shot.data[i] = back[shot.data[i]];
  return shot;
}

type Camera = { look?: { id: string; amount?: number } };
const camera = async (page: Page, id: string): Promise<Camera | undefined> => {
  const people = (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as { people: Record<string, { camera?: Camera }> };
  return Object.values(people.people)[0]?.camera;
};

/** Each patch: the preview and the export against the maths (`lut` at `amount` on the patch's own colour), and each other. */
function compare(label: string, preview: Pixels, exported: Pixels, lut: Lut, amount: number): void {
  const rows = PATCHES.map((p) => {
    const want = applyLook(lut, amount, p.rgb.map((v) => v / 255) as [number, number, number]).map((v) => v * 255);
    const pv = mean(preview, p.x, p.y);
    const ex = mean(exported, p.x, p.y);
    return { name: p.name, pvMaths: deltaE(pv, want), exMaths: deltaE(ex, want), pvEx: deltaE(pv, ex) };
  });
  const avg = (k: 'pvMaths' | 'exMaths' | 'pvEx') => rows.reduce((s, r) => s + r[k], 0) / rows.length;
  process.stdout.write(`[${label}] mean dE76 preview-maths ${avg('pvMaths').toFixed(2)}, export-maths ${avg('exMaths').toFixed(2)}, preview-export ${avg('pvEx').toFixed(2)}; ${rows.map((r) => `${r.name} ${r.pvEx.toFixed(1)}`).join(', ')}\n`);
  expect(avg('pvEx')).toBeLessThan(2);
  expect(avg('exMaths')).toBeLessThan(3);
}

async function exportVideo(page: Page, name: string): Promise<string> {
  const sheet = page.getByRole('dialog', { name: 'Export' });
  await page.getByTestId('export-open').click();
  await sheet.getByRole('radiogroup', { name: 'Resolution' }).getByRole('radio', { name: '720p', exact: true }).click();
  await sheet.getByTestId('export-start').click();
  const row = sheet.getByTestId('export-row').first();
  await expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), row.getByTestId('export-download').click()]);
  const file = test.info().outputPath(`${name}.mp4`);
  await got.saveAs(file);
  await page.keyboard.press('Escape');
  return file;
}

async function openPicture(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'People' }).click();
  await page.getByTestId('edit-person-picture').first().click();
  await expect(page.getByTestId('picture-panel')).toBeVisible();
}

test('looks: Film at 60%, import a .cube, reload, export 720p matches the preview', async ({ page }) => {
  test.setTimeout(1_500_000);
  await signIn(page);
  const fixture = makeFixture();
  const cube = makeCube();
  let showId = '';
  let lookId = '';
  try {
    const item = await upload(page, fixture);
    showId = item.showId;
    const made = await api(page, 'POST', '/api/edits', { recordingId: item.takes[0].id, name: 'E2E looks' });
    expect(made.status).toBe(201);
    const editId = made.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    await openPicture(page);

    // Film, then Intensity down to 60% by keyboard (forty steps of 1%).
    await page.getByTestId('picture-look-film').click();
    await saved(page);
    expect((await camera(page, editId))?.look).toEqual({ id: 'film' });
    await page.getByTestId('picture-look-amount').focus();
    for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowLeft');
    await saved(page);
    expect((await camera(page, editId))?.look?.amount).toBeCloseTo(0.6, 2);

    // A bad file is refused with a reason; the generated cube is imported and chosen.
    const bad = test.info().outputPath('bad.cube');
    fs.writeFileSync(bad, 'LUT_3D_SIZE 17\n0 0 0\n');
    await page.getByTestId('picture-look-file').setInputFiles(bad);
    await expect(page.getByText(/colour lines; LUT_3D_SIZE 17 needs/)).toBeVisible();

    // Reload: still Film at 60%.
    await page.reload();
    await editorUp(page);
    await openPicture(page);
    await expect(page.getByTestId('picture-look-film')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('picture-look-amount')).toHaveValue('0.6');
    const filmPreview = await previewAt(page, 2, 'preview-film');
    const filmExport = pixels(await exportVideo(page, 'film'), 2);
    compare('film 60%', filmPreview, filmExport, builtinLut('film'), 0.6);

    // Import the cube: it is chosen at once, keeping the intensity set (60%).
    await page.getByTestId('picture-look-file').setInputFiles(cube.file);
    await expect(page.getByTestId('picture-look-lut')).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
    await saved(page);
    lookId = (await camera(page, editId))?.look?.id ?? '';
    expect(lookId).toMatch(/^lut:[0-9a-f]{24}$/);
    const lutPreview = await previewAt(page, 2, 'preview-lut');
    const lutExport = pixels(await exportVideo(page, 'lut'), 2);
    compare('imported cube 60%', lutPreview, lutExport, cube.lut, 0.6);
  } finally {
    if (!showId) showId = (await ofShow(page))[0]?.showId ?? '';
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
    if (lookId) expect((await api(page, 'DELETE', `/api/edit-looks/${lookId.slice(4)}`)).status).toBe(200);
  }
});
