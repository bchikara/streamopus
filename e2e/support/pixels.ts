import { execFileSync } from 'node:child_process';
import { expect, type Page } from '@playwright/test';
import { test } from './test';
import { api, seek, unturnTable } from './editor';

/**
 * Pixel helpers for the editor's preview-equals-export specs (editor-mask.spec.ts, editor-chroma.spec.ts; the same
 * reading as editor-background.spec.ts): uploaded fixtures made with ffmpeg, frames read as RGB in BT.709, the
 * preview canvas taken back to the file's own values, a 720p export downloaded.
 */

export const W = 1280;
export const H = 720;
export const RENDER_MS = 480_000;

export interface Pixels { w: number; h: number; data: Buffer }

/** One frame of a file (or a still), scaled to 1280x720 RGB. */
export function pixels(file: string, at?: number): Pixels {
  const seekArgs = at === undefined ? [] : ['-ss', String(at)];
  const data = execFileSync('ffmpeg', ['-v', 'error', ...seekArgs, '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H}:in_color_matrix=bt709:out_range=pc:flags=accurate_rnd+full_chroma_int,format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
  return { w: W, h: H, data };
}

export function mean(p: Pixels, x: number, y: number, r = 6): [number, number, number] {
  const s = [0, 0, 0];
  let n = 0;
  for (let j = y - r; j <= y + r; j++) for (let i = x - r; i <= x + r; i++) { const o = (j * p.w + i) * 3; s[0] += p.data[o]; s[1] += p.data[o + 1]; s[2] += p.data[o + 2]; n++; }
  return s.map((v) => v / n) as [number, number, number];
}

export const near = (a: number[], b: number[], tol: number) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
export const round = (c: number[]) => c.map(Math.round);

/** An ffmpeg-made test video: `filter` draws on a `size` canvas of `color`, with a tone, `sec` long. */
export function makeVideo(name: string, color: string, size: string, sec: number, filter = 'null'): string {
  const file = test.info().outputPath(name);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${size}:r=30`, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', String(sec),
    '-filter_complex', `[0:v]${filter},format=yuv420p[v]`, '-map', '[v]', '-map', '1:a', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-shortest', file]);
  return file;
}

interface Item { key: string; name: string; showId: string; showName: string; takes: Array<{ id: string; prep?: { state: string; editable: boolean } }> }
export const ofShow = async (page: Page, show: string): Promise<Item[]> => (((await api(page, 'GET', '/api/library')).body as unknown as { items?: Item[] }).items ?? []).filter((i) => i.showName === show);

/** Adds a file to the Library as a new show and waits until it can be edited. */
export async function uploadTake(page: Page, file: string, show: string): Promise<Item> {
  await page.goto('/dashboard/library');
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add recordings' });
  await dialog.getByLabel('Show').selectOption({ label: 'New show…' });
  await dialog.getByLabel('Name of the new show').fill(show);
  await dialog.locator('input[type=file]').setInputFiles([file]);
  await dialog.getByRole('button', { name: /^Add 1 file/ }).click();
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 180_000 });
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect.poll(async () => (await ofShow(page, show))[0]?.takes[0]?.prep?.editable ?? false, { timeout: 300_000, intervals: [2000] }).toBe(true);
  return (await ofShow(page, show))[0];
}

/** The preview canvas at `t` as the file's own values (Chrome's video turn undone, as in editor-picture.spec.ts). */
export async function previewAt(page: Page, t: number, name: string): Promise<Pixels> {
  await seek(page, t);
  await page.waitForTimeout(900);
  const file = test.info().outputPath(`${name}.png`);
  await page.locator('[data-canvas]').screenshot({ path: file });
  const shot = pixels(file);
  const back = await unturnTable(page);
  for (let i = 0; i < shot.data.length; i++) shot.data[i] = back[shot.data[i]];
  return shot;
}

/** Exports the open edit at 720p and downloads the file. */
export async function exportVideo(page: Page, name: string): Promise<string> {
  const sheet = page.getByRole('dialog', { name: 'Export' });
  await page.getByTestId('export-open').click();
  await sheet.getByRole('radiogroup', { name: 'Resolution' }).getByRole('radio', { name: '720p', exact: true }).click();
  // A second export of the same edit: wait for its own row, not an earlier one that is ready.
  const ids = () => sheet.getByTestId('export-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-export') ?? ''));
  const before = new Set(await ids());
  await sheet.getByTestId('export-start').click();
  await expect.poll(async () => (await ids()).find((id) => !before.has(id)) ?? '', { timeout: 60_000 }).not.toBe('');
  const mine = (await ids()).find((id) => !before.has(id)) as string;
  const row = sheet.locator(`[data-testid="export-row"][data-export="${mine}"]`);
  await expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), row.getByTestId('export-download').click()]);
  const file = test.info().outputPath(name);
  await got.saveAs(file);
  await page.keyboard.press('Escape');
  return file;
}
