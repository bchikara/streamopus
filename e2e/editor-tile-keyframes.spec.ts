import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, saved, seek } from './support/editor';

/**
 * Keyframes on a person's main camera tile (components/tape/edit/picture/TileMotionSection.tsx,
 * lib/edit/tileKeys.ts) in the preview (preview/Tile.tsx) and the export (backend services/export/tileMotion.ts),
 * on an uploaded landscape video: a bright green picture with a white square in the middle.
 * - Add keyframe at 1 s (nothing moves); at 4 s move it right 10%, scale it to 60% and fade it to 50%: the tile
 *   glides between the two, eased in and out;
 * - a punch-in over the same stretch: the note says both apply;
 * - reload: the keyframes are still set;
 * - export 720p: the tile's place and size at 1 s, 2.5 s and 4 s, measured on the canvas (the picture against the
 *   canvas colour), against the preview at the same moments.
 * Everything goes into a new show "E2E tile keys ..." deleted at the end (with its recording, edit and export).
 */

const SHOW = `E2E tile keys ${Date.now()}`;
const RENDER_MS = 480_000;
const W = 1280;
const H = 720;

function makeFixture(): string {
  const still = test.info().outputPath('green.png');
  const video = test.info().outputPath('green tile.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x30D050:s=${W}x${H}`, '-vf', 'drawbox=x=540:y=260:w=200:h=200:color=0xFFFFFF:t=fill', '-frames:v', '1', still]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-framerate', '30', '-i', still, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '8', '-vf', 'format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-shortest', video]);
  return video;
}

interface Pixels { w: number; h: number; data: Buffer }
function pixels(file: string, at?: number): Pixels {
  const seekArgs = at === undefined ? [] : ['-ss', String(at)];
  const data = execFileSync('ffmpeg', ['-v', 'error', ...seekArgs, '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H}:flags=accurate_rnd+full_chroma_int,format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
  return { w: W, h: H, data };
}
/** The green picture's box on the canvas (green well above red and blue), in pixels. */
function greenBox(p: Pixels): { cx: number; cy: number; w: number; h: number } {
  let x0 = p.w; let y0 = p.h; let x1 = -1; let y1 = -1;
  for (let y = 0; y < p.h; y += 2) for (let x = 0; x < p.w; x += 2) {
    const o = (y * p.w + x) * 3;
    if (p.data[o + 1] > 90 && p.data[o + 1] > p.data[o] + 40) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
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
  await page.waitForTimeout(900);
  const file = test.info().outputPath(`${name}.png`);
  await page.locator('[data-canvas]').screenshot({ path: file });
  return pixels(file);
}

type Key = { t: number; x: number; s: number; o: number; ease?: string };
const keysOf = async (page: Page, id: string): Promise<Key[]> => {
  const d = (await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc as unknown as { people: Record<string, { tileKeys?: { camera?: Key[] } }> };
  return Object.values(d.people)[0]?.tileKeys?.camera ?? [];
};

async function exportVideo(page: Page): Promise<string> {
  const sheet = page.getByRole('dialog', { name: 'Export' });
  await page.getByTestId('export-open').click();
  await sheet.getByRole('radiogroup', { name: 'Resolution' }).getByRole('radio', { name: '720p', exact: true }).click();
  await sheet.getByTestId('export-start').click();
  const row = sheet.getByTestId('export-row').first();
  await expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), row.getByTestId('export-download').click()]);
  const file = test.info().outputPath('tile-keys.mp4');
  await got.saveAs(file);
  await page.keyboard.press('Escape');
  return file;
}

async function press(page: Page, testId: string, key: string, times: number): Promise<void> {
  await page.getByTestId(testId).focus();
  for (let i = 0; i < times; i++) await page.keyboard.press(key);
}

test('tile keyframes: move, scale and fade the camera tile, with a punch-in; reload; preview equals export 720p', async ({ page }) => {
  test.setTimeout(1_200_000);
  await signIn(page);
  const fixture = makeFixture();
  let showId = '';
  try {
    const item = await upload(page, fixture);
    showId = item.showId;
    const made = await api(page, 'POST', '/api/edits', { recordingId: item.takes[0].id, name: 'E2E tile keys' });
    expect(made.status).toBe(201);
    const editId = made.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    await page.getByRole('tab', { name: 'People' }).click();
    await page.getByTestId('edit-person-picture').first().click();
    await expect(page.getByTestId('tile-keyframes')).toBeVisible();

    await seek(page, 1);
    await page.getByTestId('tile-key-add').click();
    await saved(page);
    await seek(page, 4);
    await page.waitForTimeout(300);
    await press(page, 'tile-key-x', 'ArrowRight', 20);
    await press(page, 'tile-key-s', 'ArrowLeft', 40);
    await press(page, 'tile-key-o', 'ArrowLeft', 50);
    await saved(page);
    await page.getByRole('combobox', { name: /Easing after the keyframe/ }).first().selectOption('inOut');
    await saved(page);
    const keys = await keysOf(page, editId);
    expect(keys).toHaveLength(2);
    expect(keys[1].x).toBeCloseTo(10, 1);
    expect(keys[1].s).toBeCloseTo(0.6, 2);
    expect(keys[1].o).toBeCloseTo(0.5, 2);
    expect(keys[0].ease).toBe('inOut');

    // A punch-in on the same stretch: both apply, and the section says so.
    await page.getByTestId('picture-punch-add').click();
    await expect(page.getByTestId('tile-key-punch-note')).toBeVisible();
    await saved(page);

    await page.reload();
    await editorUp(page);
    await page.getByRole('tab', { name: 'People' }).click();
    await page.getByTestId('edit-person-picture').first().click();
    await expect(page.getByTestId('tile-key-row')).toHaveCount(2);
    const moments = [1, 2.5, 4];
    const preview = [];
    for (const t of moments) preview.push(greenBox(await previewAt(page, t, `preview-${t}`)));

    const file = await exportVideo(page);
    const exported = moments.map((t) => greenBox(pixels(file, t)));
    moments.forEach((t, i) => process.stdout.write(`\n[${t}s] preview centre ${preview[i].cx.toFixed(0)},${preview[i].cy.toFixed(0)} width ${preview[i].w}; export centre ${exported[i].cx.toFixed(0)},${exported[i].cy.toFixed(0)} width ${exported[i].w}`));
    process.stdout.write('\n');
    // At 4 s the tile sits 10% of the width right of where it started and is 60% of its size.
    expect(Math.abs(exported[2].cx - exported[0].cx - 0.1 * W)).toBeLessThan(8);
    expect(Math.abs(exported[2].w / exported[0].w - 0.6)).toBeLessThan(0.03);
    for (let i = 0; i < moments.length; i++) {
      expect(Math.abs(preview[i].cx - exported[i].cx)).toBeLessThan(0.01 * W);
      expect(Math.abs(preview[i].w - exported[i].w)).toBeLessThan(0.015 * W);
    }
    fs.rmSync(file, { force: true });
  } finally {
    if (!showId) showId = (await ofShow(page))[0]?.showId ?? '';
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});
