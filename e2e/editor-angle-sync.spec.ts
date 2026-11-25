import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { api, editorUp, saved } from './support/editor';

/**
 * Sync by sound in the editor (components/tape/edit/multicam/AngleSync.tsx, lib/edit/angleSync.ts,
 * backend POST /api/edits/:id/angle-sync):
 * - two camera files of one person ("Ann"), red and blue, sharing one sound, are added "Together, same
 *   moment" (synced at import, so their sound lines up);
 * - the blue camera is put 0.5 s out of step through the API (doc.camOffsets), as a wrong sync would;
 * - in the editor, Sync opens the panel under the angle strip, Follow is Ann's red camera, Sync by sound
 *   answers "Synced" and the blue camera goes back to about 0 (one undo step, stored on the server);
 * - undo puts the 0.5 s back; a nudge of one frame moves it 33 ms and is stored;
 * - another account's edit id answers 404 (owner only); too many files answer 400.
 * Everything is made in a new show "E2E angle sync ..." and deleted at the end.
 */

const SHOW = `E2E angle sync ${Date.now()}`;
let WORK = '';

function makeCamera(name: string, color: string, sec: number): string {
  const file = path.join(WORK, name);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=320x240:r=30`, '-f', 'lavfi', '-i', 'anoisesrc=color=pink:seed=11:sample_rate=48000:amplitude=0.3', '-t', String(sec),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-shortest', file]);
  return file;
}

interface Item { showId: string; showName: string; takes: Array<{ id: string; prep?: { editable?: boolean } }> }
type Doc = { camOffsets?: Record<string, number> } & Record<string, unknown>;
const ofShow = async (page: Page): Promise<Item[]> => (((await api(page, 'GET', '/api/library')).body as unknown as { items?: Item[] }).items ?? []).filter((i) => i.showName === SHOW);
const edit = async (page: Page, id: string) => (await api(page, 'GET', `/api/edits/${id}`)).body!.edit as unknown as { doc: Doc; rev: number };

test('angle sync: a camera out of step is put back by its sound, undo, nudge by a frame', async ({ page }) => {
  test.setTimeout(900_000);
  WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-e2e-angle-sync-'));
  await signIn(page);
  let showId = '';
  let editId = '';
  try {
    const files = [makeCamera('Ann red.mp4', 'red', 40), makeCamera('Ann blue.mp4', 'blue', 40)];
    await page.goto('/dashboard/library');
    await page.getByRole('button', { name: 'Add recordings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add recordings' });
    await dialog.getByLabel('Show').selectOption({ label: 'New show…' });
    await dialog.getByLabel('Name of the new show').fill(SHOW);
    await dialog.locator('input[type=file]').setInputFiles(files);
    await dialog.getByRole('radio', { name: 'Together, same moment' }).click();
    await dialog.getByLabel('Who is in Ann red.mp4').fill('Ann');
    await dialog.getByLabel('Who is in Ann blue.mp4').fill('Ann');
    await dialog.getByRole('button', { name: 'Add as one recording' }).click();
    await expect(dialog.getByRole('list', { name: 'Files in this take' })).toBeVisible({ timeout: 300_000 });
    const items = await ofShow(page);
    showId = items[0].showId;
    const takeId = items[0].takes[0].id;
    await expect.poll(async () => (await ofShow(page))[0]?.takes[0]?.prep?.editable ?? false, { timeout: 180_000 }).toBe(true);
    const made = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: 'E2E angle sync' });
    expect(made.status).toBe(201);
    editId = made.body!.edit!.id;

    // Which file is the blue angle: the second camera of Ann in the editor's source.
    const source = (await api(page, 'GET', `/api/edits/${editId}`)).body as unknown as { source?: { people: Array<{ name: string; video?: { trackId: string }; audio?: { trackId: string }; angles?: Array<{ trackId: string }> }> } } | null;
    const ann = source?.source?.people.find((p) => p.name === 'Ann');
    const blue = ann?.angles?.[0]?.trackId ?? '';
    // The reference the panel starts on: Ann's separate sound when the import made one, else her main camera.
    const redCam = ann?.audio?.trackId ?? ann?.video?.trackId ?? '';
    expect(blue && redCam).toBeTruthy();
    const first = await edit(page, editId);
    expect((await api(page, 'PUT', `/api/edits/${editId}`, { rev: first.rev, doc: { ...first.doc, camOffsets: { [blue]: 0.5 } } })).status).toBe(200);

    // The endpoint is owner-checked and bounded.
    expect((await api(page, 'POST', `/api/edits/${'0'.repeat(24)}/angle-sync`, { reference: redCam, files: [blue] })).status).toBe(404);
    expect((await api(page, 'POST', `/api/edits/${editId}/angle-sync`, { reference: redCam, files: Array.from({ length: 9 }, (_, i) => `${i}`.repeat(24)) })).status).toBe(400);

    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    await page.getByTestId('edit-angle-sync').click();
    const panel = page.getByTestId('angle-sync');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('angle-sync-reference')).toHaveValue(redCam);
    const row = panel.locator(`[data-testid="angle-sync-row"][data-cam="${blue}"]`);
    await expect(row.getByTestId('angle-sync-offset')).toHaveText('+500 ms');
    await panel.getByTestId('angle-sync-run').click();
    await expect(panel.getByTestId('angle-sync-status')).toContainText('Syncing by sound');
    await expect(panel.getByTestId('angle-sync-status')).toContainText(/of \d synced/, { timeout: 120_000 });
    await expect(row).toContainText('Synced');
    await page.screenshot({ path: test.info().outputPath('angle-sync.png') });
    await saved(page);
    const after = (await edit(page, editId)).doc.camOffsets?.[blue] ?? 0;
    expect(Math.abs(after)).toBeLessThan(0.01);

    await page.keyboard.press('ControlOrMeta+z');
    await saved(page);
    expect((await edit(page, editId)).doc.camOffsets?.[blue]).toBe(0.5);
    await row.getByRole('button', { name: 'One frame later' }).click();
    await saved(page);
    expect(Math.abs(((await edit(page, editId)).doc.camOffsets?.[blue] ?? 0) - 0.533)).toBeLessThan(0.002);
    await row.getByRole('button', { name: 'Reset' }).click();
    await saved(page);
    expect((await edit(page, editId)).doc.camOffsets?.[blue]).toBeUndefined();
  } finally {
    if (editId) await api(page, 'DELETE', `/api/edits/${editId}`);
    fs.rmSync(WORK, { recursive: true, force: true });
    if (showId) expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
  }
});
