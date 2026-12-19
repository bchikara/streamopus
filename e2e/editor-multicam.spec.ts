import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, saved, seek, undo } from './support/editor';

/**
 * Multicam editing (lib/edit/angles.ts, components/tape/edit/multicam/):
 * - two camera files of one person ("Ann"), a red one and a blue one with the same sound, are added
 *   "Together, same moment" from the Library and synced by sound into one take;
 * - the editor shows the angle viewer (Layout plus two angles) and the Camera row;
 * - 2 at 2 s cuts to the blue angle, 1 at 4 s back to red, while paused and while playing; each is
 *   one undo step; the preview tile shows the chosen angle's file with no hold at the switch;
 * - Option+2 changes the shot under the playhead without a new cut; Delete on a picked block removes it;
 * - dragging a switch edge on the Camera row moves it (roll);
 * - a 720p export shows red and blue at the right moments.
 * Everything is made in a new show "E2E multicam ..." and deleted at the end.
 */

const SHOW = `E2E multicam ${Date.now()}`;
const RENDER_MS = 480_000;
let WORK = '';

/** A camera file: one colour, and a noise everyone's files share (so they sync at 0). */
function makeCamera(name: string, color: string, sec: number): string {
  const file = path.join(WORK, name);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=320x240:r=30`, '-f', 'lavfi', '-i', `anoisesrc=color=pink:seed=7:sample_rate=48000:amplitude=0.3`, '-t', String(sec),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-shortest', file]);
  return file;
}

function colourAt(file: string, sec: number): number[] {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(sec), '-i', file, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [raw[0], raw[1], raw[2]];
}
const red = (c: number[]) => c[0] > 180 && c[2] < 80;
const blue = (c: number[]) => c[2] > 180 && c[0] < 80;

interface Item { showId: string; showName: string; takes: Array<{ id: string; prep?: { editable?: boolean } }> }
const ofShow = async (page: Page): Promise<Item[]> => (((await api(page, 'GET', '/api/library')).body as unknown as { items?: Item[] }).items ?? []).filter((i) => i.showName === SHOW);
const angles = async (page: Page, editId: string) => (((await api(page, 'GET', `/api/edits/${editId}`)).body!.edit!.doc as unknown as { angles?: Array<{ id: string; at: number; cam: string }> }).angles ?? []);
const seatFile = (page: Page) => page.locator('[data-seat]').first().evaluate((el) => (el.querySelector('video[style*="opacity: 1"]') as HTMLVideoElement | null)?.src ?? '');

test('multicam: cut between two cameras of one person live and paused, fix a switch, export the chosen angles', async ({ page }) => {
  test.setTimeout(1_200_000);
  WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-e2e-multicam-'));
  await signIn(page);
  let showId = '';
  let editId = '';
  try {
    const wide = makeCamera('Ann wide.mp4', 'red', 8);
    const close = makeCamera('Ann close.mp4', 'blue', 8);
    await page.goto('/dashboard/library');
    await page.getByRole('button', { name: 'Add recordings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add recordings' });
    await dialog.getByLabel('Show').selectOption({ label: 'New show…' });
    await dialog.getByLabel('Name of the new show').fill(SHOW);
    await dialog.locator('input[type=file]').setInputFiles([wide, close]);
    await dialog.getByRole('radio', { name: 'Together, same moment' }).click();
    await dialog.getByLabel('Who is in Ann wide.mp4').fill('Ann');
    await dialog.getByLabel('Who is in Ann close.mp4').fill('Ann');
    await dialog.getByRole('button', { name: 'Add as one recording' }).click();
    await expect(dialog.getByRole('list', { name: 'Files in this take' })).toBeVisible({ timeout: 300_000 });
    const items = await ofShow(page);
    showId = items[0].showId;
    const takeId = items[0].takes[0].id;
    await expect.poll(async () => (await ofShow(page))[0]?.takes[0]?.prep?.editable ?? false, { timeout: 180_000 }).toBe(true);
    const edit = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: 'E2E multicam' });
    expect(edit.status).toBe(201);
    editId = edit.body!.edit!.id;

    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    const strip = page.getByTestId('edit-angles');
    await expect(strip.getByTestId('edit-angle')).toHaveCount(3);
    await expect(page.getByTestId('edit-angle-block')).toHaveCount(1);
    await page.screenshot({ path: test.info().outputPath('angles.png') });
    const firstFile = await seatFile(page);

    // Paused: 2 at 2 s cuts to the second camera; one undo step each.
    await seek(page, 2);
    await page.getByTestId('edit-track').focus();
    await page.keyboard.press('2');
    await expect(page.getByTestId('edit-angle-block')).toHaveCount(2);
    await expect.poll(() => seatFile(page)).not.toBe(firstFile);
    await undo(page);
    await expect(page.getByTestId('edit-angle-block')).toHaveCount(1);
    await page.keyboard.press('2');
    await saved(page);
    let list = await angles(page, editId);
    expect(list.map((a) => a.at)).toEqual([2]);

    // Playing: 1 pressed about 4 s in cuts back, with no hold at the switch.
    await seek(page, 3.2);
    await page.waitForTimeout(600);
    await page.keyboard.press('Space');
    await expect.poll(() => page.evaluate(() => (window as unknown as { __cuePlayer: { time: number } }).__cuePlayer.time), { timeout: 5000 }).toBeGreaterThan(4);
    await page.keyboard.press('1');
    const held = await page.evaluate(async () => {
      const p = (window as unknown as { __cuePlayer: { getState(): { waiting: boolean } } }).__cuePlayer;
      let n = 0;
      for (let i = 0; i < 30; i++) { if (p.getState().waiting) n++; await new Promise((r) => requestAnimationFrame(r)); }
      return n;
    });
    await page.keyboard.press('Space');
    expect(held).toBeLessThan(3);
    await saved(page);
    list = await angles(page, editId);
    expect(list).toHaveLength(2);
    expect(list[1].at).toBeGreaterThan(4);
    expect(list[1].at).toBeLessThan(5);

    // Option+2 at 6 s: the shot there becomes the second camera without a new cut (Final Cut's Switch).
    await seek(page, 6);
    await page.keyboard.press('Alt+2');
    await saved(page);
    list = await angles(page, editId);
    expect(list).toHaveLength(1);
    expect(list[0].at).toBe(2);

    // Put a switch back at 4.5 s, then drag it to about 5.5 s on the Camera row, then delete it.
    await seek(page, 4.5);
    await page.keyboard.press('1');
    await saved(page);
    const edge = page.getByTestId('edit-angle-edge').nth(1);
    const box = (await edge.boundingBox())!;
    const pps = await page.evaluate(() => { const el = document.querySelector('[data-testid="edit-track"]') as HTMLElement; const p = (window as unknown as { __cuePlayer: { length: number } }).__cuePlayer; return (el.scrollWidth - 48) / p.length; });
    await page.mouse.move(box.x + 3, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 3 + pps, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await saved(page);
    list = await angles(page, editId);
    expect(Math.abs(list[1].at - 5.5)).toBeLessThan(0.25);
    await page.getByTestId('edit-angle-block').nth(2).click();
    await page.keyboard.press('Delete');
    await saved(page);
    expect(await angles(page, editId)).toHaveLength(1);

    // Final: red to 2 s, blue after. Export and look.
    await page.getByTestId('export-open').click();
    const sheet = page.getByRole('dialog', { name: 'Export' });
    await sheet.getByRole('radiogroup', { name: 'Resolution' }).getByRole('radio', { name: '720p', exact: true }).click();
    await sheet.getByTestId('export-start').click();
    const row = sheet.getByTestId('export-row').first();
    await expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
    const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), row.getByTestId('export-download').click()]);
    const out = path.join(WORK, 'multicam.mp4');
    await got.saveAs(out);
    const colours = [0.5, 1.8, 2.2, 5, 7.5].map((t) => colourAt(out, t));
    process.stdout.write(`\n[export] colours ${JSON.stringify(colours)}\n`);
    expect(red(colours[0]) && red(colours[1])).toBe(true);
    expect(blue(colours[2]) && blue(colours[3]) && blue(colours[4])).toBe(true);
  } finally {
    if (editId) {
      const exports = (await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports?: Array<{ id: string }> } | null;
      for (const e of exports?.exports ?? []) await api(page, 'DELETE', `/api/exports/${e.id}`);
      await api(page, 'DELETE', `/api/edits/${editId}`);
    }
    fs.rmSync(WORK, { recursive: true, force: true });
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});
