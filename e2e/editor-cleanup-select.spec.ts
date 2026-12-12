import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { API, api, editorUp, saved, seek, undo, redo } from './support/editor';

/**
 * Clean up's review list with ticks (components/tape/edit/transcript/SuggestionGroup.tsx, lib/edit/cleanup.ts
 * selectedOf): every suggestion starts ticked, an untick keeps that one, "Remove N selected" cuts only the ticked
 * ones as one undo step, undo and redo work, and preview and export agree on the result frame by frame.
 *
 * The file: four colour blocks (red, green, blue, yellow) with a tone in each and a 2.5 s silence at the end of
 * the first three (red 0-4.5 s, green 4.5-9 s, blue 9-13.5 s, yellow 13.5-15 s; tone off 2-4.5, 6.5-9, 11-13.5).
 * The middle silence is unticked, so the edit loses about 4 s and the yellow block moves to about 9.3-10.8 s:
 * at 10 s both the preview and the exported file show yellow (blue without the cuts), and at 5.5 s green
 * (the kept silence). Everything is made in a new show "E2E cleanup select ..." and deleted after.
 */

const SHOW = `E2E cleanup select ${Date.now()}`;
const RENDER_MS = 480_000;
let WORK = '';

function makeFile(): string {
  const file = path.join(WORK, 'four blocks.mp4');
  const block = (c: string, d: number) => ['-f', 'lavfi', '-i', `color=c=${c}:s=320x240:r=30:d=${d}`];
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...block('red', 4.5), ...block('green', 4.5), ...block('blue', 4.5), ...block('yellow', 1.5),
    '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*440*t)*(lt(t,2)+between(t,4.5,6.5)+between(t,9,11)+gte(t,13.5))':s=48000:d=15",
    '-filter_complex', '[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0[v]', '-map', '[v]', '-map', '4:a',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', file]);
  return file;
}

async function upload(page: Page, file: string, showId: string): Promise<void> {
  const b64 = fs.readFileSync(file).toString('base64');
  const status = await page.evaluate(async ([data, name, show, base]) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'video/mp4' }), name);
    form.append('projectId', show);
    form.append('name', name);
    const token = localStorage.getItem('token');
    const r = await fetch(`${base}/api/upload`, { method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
    return r.status;
  }, [b64, path.basename(file), showId, API] as const);
  expect(status).toBeLessThan(300);
}

interface Rec { id: string; prep?: { editable: boolean } }
async function takeOf(page: Page, showId: string): Promise<Rec | undefined> {
  const items = ((await api(page, 'GET', '/api/library')).body as unknown as { items?: Array<{ showId: string; takes: Rec[] }> }).items ?? [];
  return items.filter((i) => i.showId === showId).flatMap((i) => i.takes)[0];
}

type Colour = 'red' | 'green' | 'blue' | 'yellow' | 'other';
/** The colour of a picture's middle, from rgb24 bytes. */
function colourOf(rgb: Buffer): Colour {
  let r = 0; let g = 0; let b = 0;
  const n = rgb.length / 3;
  for (let i = 0; i < rgb.length; i += 3) { r += rgb[i]; g += rgb[i + 1]; b += rgb[i + 2]; }
  [r, g, b] = [r / n, g / n, b / n];
  if (r > 150 && g > 150 && b < 90) return 'yellow';
  if (r > 150 && g < 90 && b < 90) return 'red';
  if (g > 90 && r < 90 && b < 90) return 'green';
  if (b > 150 && r < 90 && g < 90) return 'blue';
  return 'other';
}
/** The middle 40x40 of a picture file (a PNG screenshot, or a video at `at` seconds). */
function middle(file: string, at?: number): Colour {
  const seekArgs = at === undefined ? [] : ['-ss', String(at)];
  const data = execFileSync('ffmpeg', ['-v', 'error', ...seekArgs, '-i', file, '-frames:v', '1', '-vf', 'crop=40:40:(iw-40)/2:(ih-40)/2,format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 24 });
  return colourOf(data);
}

async function previewColour(page: Page, t: number, name: string): Promise<Colour> {
  await seek(page, t);
  await page.waitForTimeout(900);
  const file = test.info().outputPath(`${name}.png`);
  await page.locator('[data-canvas]').screenshot({ path: file });
  return middle(file);
}

async function exportVideo(page: Page): Promise<string> {
  const sheet = page.getByRole('dialog', { name: 'Export' });
  await page.getByTestId('export-open').click();
  await sheet.getByRole('radiogroup', { name: 'Resolution' }).getByRole('radio', { name: '720p', exact: true }).click();
  await sheet.getByTestId('export-start').click();
  const row = sheet.getByTestId('export-row').first();
  await expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), row.getByTestId('export-download').click()]);
  const file = test.info().outputPath('cleanup-select.mp4');
  await got.saveAs(file);
  await page.keyboard.press('Escape');
  return file;
}

const seconds = (file: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());

test('clean up: untick one silence, remove the selected ones as one step, undo and redo, preview and export agree', async ({ page }) => {
  test.setTimeout(1_200_000);
  WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-e2e-pick-'));
  await signIn(page);
  const made = await api(page, 'POST', '/api/projects', { name: SHOW });
  const showId = (made.body as unknown as { show?: { id: string } }).show?.id ?? '';
  expect(showId).toBeTruthy();
  try {
    await upload(page, makeFile(), showId);
    await expect.poll(async () => (await takeOf(page, showId))?.prep?.editable ?? false, { timeout: 300_000, intervals: [2000] }).toBe(true);
    const take = (await takeOf(page, showId))!;
    const edit = await api(page, 'POST', '/api/edits', { recordingId: take.id, name: 'E2E cleanup select' });
    expect(edit.status).toBe(201);
    const editId = edit.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    const full = await page.getByTestId('edit-total').innerText();

    await page.getByRole('tab', { name: 'Transcript' }).click();
    await page.getByRole('button', { name: 'Clean up', exact: true }).click();
    const silences = page.getByTestId('cleanup-silences');
    await expect.poll(async () => Number(await silences.getByTestId('cleanup-count').innerText()), { timeout: 180_000 }).toBe(3);
    await expect(silences.getByTestId('cleanup-remove')).toHaveText('Remove all');
    await silences.getByRole('button', { name: 'Review' }).click();
    const items = silences.getByTestId('cleanup-item');
    await expect(items).toHaveCount(3);
    await expect(silences.getByTestId('cleanup-pick').nth(1)).toBeChecked();

    // Untick the middle one: the button and the totals follow before anything changes.
    const allTotals = await silences.getByTestId('cleanup-totals').innerText();
    await silences.getByTestId('cleanup-pick').nth(1).uncheck();
    await expect(silences.getByTestId('cleanup-remove')).toHaveText('Remove 2 selected');
    await expect(silences.getByTestId('cleanup-totals')).toContainText('in 2 places');
    expect(await silences.getByTestId('cleanup-totals').innerText()).not.toBe(allTotals);
    await expect(silences.getByTestId('cleanup-select-all')).toHaveJSProperty('indeterminate', true);
    await expect(page.getByTestId('edit-total')).toHaveText(full);
    await page.screenshot({ path: test.info().outputPath('cleanup-ticks.png') });

    // Hear one first: Play starts the player.
    await items.first().getByRole('button', { name: /^Play/ }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __cuePlayer: { getState(): { playing: boolean } } }).__cuePlayer.getState().playing)).toBe(true);
    await page.keyboard.press('k');

    // Remove selected: two out, the unticked one kept, one undo step.
    await silences.getByTestId('cleanup-remove').click();
    await expect(page.getByRole('button', { name: 'Undo Removed 2 silences' })).toBeEnabled();
    await expect(items.nth(0)).toHaveAttribute('data-out', 'true');
    await expect(items.nth(1)).not.toHaveAttribute('data-out', 'true');
    await expect(items.nth(2)).toHaveAttribute('data-out', 'true');
    await expect(silences.getByTestId('cleanup-remove')).toBeDisabled();
    const cut = await page.getByTestId('edit-total').innerText();
    expect(cut).not.toBe(full);
    await undo(page);
    await expect(page.getByTestId('edit-total')).toHaveText(full);
    await expect(items.nth(0)).not.toHaveAttribute('data-out', 'true');
    await redo(page);
    await expect(page.getByTestId('edit-total')).toHaveText(cut);
    await saved(page);

    const clips = (await api(page, 'GET', `/api/edits/${editId}`)).body!.edit!.doc.clips as Array<{ start: number; end: number }>;
    const kept = clips.reduce((s, c) => s + c.end - c.start, 0);
    expect(clips.length).toBe(3);
    expect(kept).toBeGreaterThan(10.3);
    expect(kept).toBeLessThan(11.3);
    // The kept silence (6.5-9 s) is whole in the edit.
    expect(clips.some((c) => c.start <= 6.6 && c.end >= 8.9)).toBe(true);

    // Preview and export agree: yellow at 10 s (it would be blue without the cuts), green in the kept silence.
    const p10 = await previewColour(page, 10, 'preview-10');
    const p55 = await previewColour(page, 5.5, 'preview-5.5');
    expect([p10, p55]).toEqual(['yellow', 'green']);
    const file = await exportVideo(page);
    // A Free account's export ends with the 2 s "Made with Cue" card (backend services/export/endCard.ts END_CARD_SEC).
    const extra = seconds(file) - kept;
    expect(Math.min(Math.abs(extra), Math.abs(extra - 2))).toBeLessThan(0.15);
    expect([middle(file, 10), middle(file, 5.5)]).toEqual([p10, p55]);
    process.stdout.write(`\n[cleanup select] kept ${kept.toFixed(2)} s, export ${seconds(file).toFixed(2)} s, preview/export at 10 s ${p10}, at 5.5 s ${p55}\n`);
  } finally {
    if (showId) await api(page, 'DELETE', `/api/projects/${showId}`);
    fs.rmSync(WORK, { recursive: true, force: true });
  }
});
