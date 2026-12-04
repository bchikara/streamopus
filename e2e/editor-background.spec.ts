import { execFileSync } from 'node:child_process';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, saved, seek } from './support/editor';
import { displayUnturn } from '../frontend/lib/edit/pictureDisplay';

/**
 * A camera's background in the editor (components/tape/edit/picture/BackgroundSection.tsx, background/) and in the
 * export (backend services/export/backgroundFilter.ts, backgroundMasks.ts), on an uploaded green-screen video: a
 * warm square (the person) and a moving bar (a hand) on an evenly lit green screen.
 * - People > picture > Background: Colour (lime), Green screen, pick the screen colour by clicking the green in the
 *   preview; the corners turn lime and the person stays warm, in the preview;
 * - reload: still set;
 * - export 720p: corners lime with no green left, the person warm, and preview and export agree on the same moment;
 * - then Auto (AI) on Canvas: the setting is stored and the preview says it is getting ready or draws the layer
 *   (no person in this picture, so nothing more is asserted about the mask).
 * Everything goes into a new show "E2E background ..." deleted at the end.
 */

const SHOW = `E2E background ${Date.now()}`;
const RENDER_MS = 480_000;
const W = 1280;
const H = 720;

function makeFixture(): string {
  const video = test.info().outputPath('green screen.mp4');
  // The moving box is an overlay, not drawbox: ffmpeg 8.1 refuses a drawbox position that uses t.
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x0AB140:s=1280x720:r=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-f', 'lavfi', '-i', 'color=c=0xC88C6E:s=120x60:r=30', '-t', '8',
    '-filter_complex', "[0:v]drawbox=x=440:y=200:w=400:h=520:color=0xC88C6E:t=fill[bg];[bg][2:v]overlay=x='860+t*40':y=300:eval=frame:shortest=1,format=yuv420p[v]",
    '-map', '[v]', '-map', '1:a', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-shortest', video]);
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
/** Share of the picture still screen-green (green well above red and blue). */
/** Share of key-green pixels left. The lime fill (199, 240, 0) itself is green-dominant by 41, so pixels near it are not counted. */
function greenLeft(p: Pixels): number {
  let g = 0;
  for (let i = 0; i < p.w * p.h; i += 7) {
    const o = i * 3; const r = p.data[o]; const gr = p.data[o + 1]; const b = p.data[o + 2];
    const lime = Math.abs(r - 199) <= 30 && Math.abs(gr - 240) <= 30 && b <= 40;
    if (!lime && gr > r + 40 && gr > b + 40) g++;
  }
  return g / (p.w * p.h / 7);
}
const near = (a: number[], b: number[], tol: number) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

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

/** The preview canvas as the file's own values (Chrome's video turn undone, as in editor-picture.spec.ts). */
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

type Bg = { mode?: string; method?: string; color?: string; key?: { color: string } };
const camera = async (page: Page, id: string) => Object.values((await api(page, 'GET', `/api/edits/${id}`)).body!.edit!.doc.people as Record<string, { camera?: { bg?: Bg } }>)[0]?.camera;

async function exportVideo(page: Page): Promise<string> {
  const sheet = page.getByRole('dialog', { name: 'Export' });
  await page.getByTestId('export-open').click();
  await sheet.getByRole('radiogroup', { name: 'Resolution' }).getByRole('radio', { name: '720p', exact: true }).click();
  await sheet.getByTestId('export-start').click();
  const row = sheet.getByTestId('export-row').first();
  await expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), row.getByTestId('export-download').click()]);
  const file = test.info().outputPath('background.mp4');
  await got.saveAs(file);
  await page.keyboard.press('Escape');
  return file;
}

test('background: green screen to a colour by clicking the screen, reload, export 720p, then AI on the canvas', async ({ page }) => {
  test.setTimeout(1_200_000);
  await signIn(page);
  const fixture = makeFixture();
  let showId = '';
  try {
    const item = await upload(page, fixture);
    showId = item.showId;
    const made = await api(page, 'POST', '/api/edits', { recordingId: item.takes[0].id, name: 'E2E background' });
    expect(made.status).toBe(201);
    const editId = made.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);

    await page.getByRole('tab', { name: 'People' }).click();
    await page.getByTestId('edit-person-picture').first().click();
    await expect(page.getByTestId('picture-panel')).toBeVisible();
    const modes = page.getByTestId('bg-mode');
    await modes.getByRole('radio', { name: 'Colour' }).click();
    await page.getByRole('button', { name: 'Colour #c7f000' }).click();
    await page.getByTestId('bg-method').getByRole('radio', { name: 'Green screen' }).click();
    // Pick the screen colour by clicking the green near the tile's top-left corner.
    await page.getByTestId('bg-key-pick').click();
    const tool = page.getByTestId('picture-tool');
    await expect(tool).toBeVisible();
    const box = (await tool.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.08, box.y + box.height * 0.1);
    await expect(tool).toHaveCount(0);
    await saved(page);
    const bg = (await camera(page, editId))?.bg;
    expect(bg?.mode).toBe('color');
    expect(bg?.method).toBe('key');
    expect(bg?.color).toBe('#c7f000');
    const picked = parseInt(bg!.key!.color.slice(1), 16);
    expect((picked >> 8) & 255).toBeGreaterThan(140);
    await expect(page.getByTestId('background-layer')).toBeVisible();

    const p = await previewAt(page, 1, 'preview-keyed');
    const corner = mean(p, 60, 60);
    const person = mean(p, 640, 460);
    process.stdout.write(`\n[preview] corner ${corner.map(Math.round)} person ${person.map(Math.round)}\n`);
    expect(near(corner, [199, 240, 0], 14)).toBe(true);
    expect(near(person, [200, 140, 110], 14)).toBe(true);

    await page.reload();
    await editorUp(page);
    await page.getByRole('tab', { name: 'People' }).click();
    await page.getByTestId('edit-person-picture').first().click();
    await expect(page.getByTestId('bg-mode').getByRole('radio', { name: 'Colour' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('bg-method').getByRole('radio', { name: 'Green screen' })).toHaveAttribute('aria-checked', 'true');

    const file = await exportVideo(page);
    const e = pixels(file, 1);
    const eCorner = mean(e, 60, 60);
    const ePerson = mean(e, 640, 460);
    process.stdout.write(`[export] corner ${eCorner.map(Math.round)} person ${ePerson.map(Math.round)} green left ${(greenLeft(e) * 100).toFixed(3)}%\n`);
    expect(greenLeft(e)).toBeLessThan(0.002);
    expect(near(eCorner, [199, 240, 0], 10)).toBe(true);
    expect(near(ePerson, [200, 140, 110], 10)).toBe(true);
    expect(near(corner, eCorner, 12) && near(person, ePerson, 12)).toBe(true);

    // AI on the canvas: stored, and the preview either draws it or says it is getting ready.
    await modes.getByRole('radio', { name: 'Canvas' }).click();
    await page.getByTestId('bg-method').getByRole('radio', { name: 'Auto (AI)' }).click();
    await saved(page);
    const ai = (await camera(page, editId))?.bg;
    expect(ai?.mode).toBe('canvas');
    expect(ai?.method).toBeUndefined();
    await expect.poll(async () => (await page.getByTestId('background-layer').isVisible()) || (await page.getByTestId('bg-note').count()) > 0, { timeout: 30_000 }).toBe(true);
    await modes.getByRole('radio', { name: 'Off' }).click();
    await saved(page);
    expect((await camera(page, editId))?.bg).toBeUndefined();
  } finally {
    if (!showId) showId = (await ofShow(page))[0]?.showId ?? '';
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});
