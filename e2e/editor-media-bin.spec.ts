import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { signIn } from './support/helpers';
import { API, api, editorUp, saved } from './support/editor';

/**
 * The editor's media bin, organised (components/tape/edit/sources/, backend controllers/mediaBinController.ts):
 * - folders: a new folder is named in place, an item is dragged into it and moved out from its menu, the folder
 *   is renamed, then deleted after a question; its media stays at the top level;
 * - sort: Name puts "Alpha" before "Zulu", Oldest the first file added first;
 * - rename: an added file's display name changes on its row and on the server;
 * - remove: refused while an edit uses it (the edit is named), removed after the question when unused;
 * - other shows: a file of the owner's second show is listed under "Other shows" and added to this edit, which
 *   then plays it; the server refuses another account's files (checked in media-bin-folders.check.ts).
 * Two shows "E2E media bin ..." are made and deleted at the end with everything in them.
 */

const STAMP = Date.now();
const SHOW = `E2E media bin ${STAMP}`;
const OTHER = `E2E media bin other ${STAMP}`;
let WORK = '';

function makeFile(name: string, color: string, sec: number): string {
  const file = path.join(WORK, name);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=320x240:r=30`, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', String(sec),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-shortest', file]);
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
    const r = await fetch(`${base}/api/upload`, { method: 'POST', credentials: 'include', body: form });
    return r.status;
  }, [b64, path.basename(file), showId, API] as const);
  expect(status).toBeLessThan(300);
}

interface Rec { id: string; name: string; prep?: { editable: boolean } }
async function recordingsOf(page: Page, showId: string): Promise<Rec[]> {
  const items = ((await api(page, 'GET', '/api/library')).body as unknown as { items?: Array<{ showId: string; takes: Rec[] }> }).items ?? [];
  return items.filter((i) => i.showId === showId).flatMap((i) => i.takes);
}
const editable = (page: Page, showId: string, count: number) => expect.poll(async () => (await recordingsOf(page, showId)).filter((r) => r.prep?.editable).length, { timeout: 240_000 }).toBe(count);

async function makeShow(page: Page, name: string): Promise<string> {
  const made = await api(page, 'POST', '/api/projects', { name });
  const id = (made.body as unknown as { show?: { id: string } }).show?.id ?? '';
  expect(id).toBeTruthy();
  return id;
}

test('media bin: folders, sort, rename, remove (refused while used) and adding from another show', async ({ page }) => {
  test.setTimeout(900_000);
  WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-e2e-bin-'));
  await signIn(page);
  const showId = await makeShow(page, SHOW);
  const otherId = await makeShow(page, OTHER);
  const edits: string[] = [];
  try {
    await upload(page, makeFile('Take.mp4', 'gray', 6), showId);
    await editable(page, showId, 1);
    await upload(page, makeFile('Zulu.mp4', 'red', 3), showId);
    await upload(page, makeFile('Alpha.mp4', 'blue', 3), showId);
    await upload(page, makeFile('Elsewhere.mp4', 'green', 3), otherId);
    await editable(page, showId, 3);
    await editable(page, otherId, 1);
    const take = (await recordingsOf(page, showId)).find((r) => r.name.startsWith('Take')) as Rec;
    const edit = await api(page, 'POST', '/api/edits', { recordingId: take.id, name: 'E2E media bin' });
    expect(edit.status).toBe(201);
    const editId = edit.body!.edit!.id;
    edits.push(editId);

    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    await page.getByRole('tab', { name: 'Media' }).click();
    const panel = page.getByTestId('media-panel');
    const row = (name: string) => panel.getByTestId('bin-item').filter({ hasText: name });
    await expect(panel.getByTestId('bin-item')).toHaveCount(3);

    // Sort.
    await panel.getByTestId('bin-sort').selectOption('name');
    await expect(panel.getByTestId('bin-item').first()).toContainText('Alpha');
    await panel.getByTestId('bin-sort').selectOption('oldest');
    await expect(panel.getByTestId('bin-item').first()).toContainText('Take');

    // A folder: made and named in place, Zulu dragged into it, the folder opened.
    await panel.getByTestId('bin-new-folder').click();
    await panel.getByTestId('bin-folder-name-input').fill('B-roll');
    await panel.getByTestId('bin-folder-name-input').press('Enter');
    const folder = panel.getByTestId('bin-folder').filter({ hasText: 'B-roll' });
    await expect(folder).toContainText('Empty');
    await row('Zulu').dragTo(folder);
    await expect(folder).toContainText('1 item');
    await expect(row('Zulu')).toHaveCount(0);
    await folder.getByTestId('bin-folder-open').click();
    await expect(panel.getByTestId('bin-folder-title')).toHaveText('B-roll');
    await expect(row('Zulu')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('bin-folder.png') });

    // Moved out from its menu; then back in, and the folder renamed and deleted: Zulu stays.
    await row('Zulu').getByTestId('bin-item-more').click();
    await panel.getByRole('menuitem', { name: 'Move to Top level' }).click();
    await expect(row('Zulu')).toHaveCount(0);
    await panel.getByTestId('bin-folder-back').click();
    await expect(row('Zulu')).toBeVisible();
    await row('Zulu').getByTestId('bin-item-more').click();
    await panel.getByRole('menuitem', { name: 'Move to B-roll' }).click();
    await folder.getByRole('button', { name: 'Rename folder B-roll' }).click();
    await panel.getByTestId('bin-folder-name-input').fill('Cutaways');
    await panel.getByTestId('bin-folder-name-input').press('Enter');
    const renamed = panel.getByTestId('bin-folder').filter({ hasText: 'Cutaways' });
    await expect(renamed).toBeVisible();
    const stored = (await api(page, 'GET', `/api/edits/${editId}/bin`)).body as unknown as { folders: Array<{ name: string; items: string[] }> };
    expect(stored.folders.map((f) => [f.name, f.items.length])).toEqual([['Cutaways', 1]]);
    await renamed.getByTestId('bin-folder-delete').click();
    await expect(renamed.getByTestId('bin-folder-confirm')).toContainText('nothing is deleted');
    await renamed.getByTestId('bin-folder-delete-yes').click();
    await expect(panel.getByTestId('bin-folder')).toHaveCount(0);
    await expect(row('Zulu')).toBeVisible();

    // Rename an added file.
    await row('Alpha').getByTestId('bin-item-more').click();
    await panel.getByRole('menuitem', { name: 'Rename' }).click();
    await panel.getByTestId('bin-item-name-input').fill('Alpha wide');
    await panel.getByTestId('bin-item-name-input').press('Enter');
    await expect(row('Alpha wide')).toBeVisible();
    await expect.poll(async () => (await recordingsOf(page, showId)).some((r) => r.name === 'Alpha wide')).toBe(true);

    // Remove: refused while this edit uses it, naming the edit; removed once it is out.
    await row('Zulu').getByRole('button', { name: /to the end/ }).click();
    // Adding fetches the file's details first; until the clip lands the save state still reads "saved".
    await expect(page.getByTestId('edit-clip')).toHaveCount(2);
    await saved(page);
    await row('Zulu').getByTestId('bin-item-more').click();
    await panel.getByTestId('bin-item-remove').click();
    await row('Zulu').getByTestId('bin-remove-yes').click();
    await expect(row('Zulu').getByTestId('bin-item-note')).toContainText('"E2E media bin"');
    await page.keyboard.press('ControlOrMeta+z');
    await saved(page);
    await row('Zulu').getByTestId('bin-item-more').click();
    await panel.getByTestId('bin-item-remove').click();
    await row('Zulu').getByTestId('bin-remove-yes').click();
    await expect(row('Zulu')).toHaveCount(0);
    await expect.poll(async () => (await recordingsOf(page, showId)).some((r) => r.name.startsWith('Zulu'))).toBe(false);

    // Other shows: browse the second show and add its file; the edit refers to it.
    await panel.getByTestId('bin-other-shows').click();
    await panel.getByTestId('bin-show-picker').selectOption({ label: `${OTHER} (1)` });
    await expect(row('Elsewhere')).toBeVisible();
    await expect(row('Elsewhere').getByTestId('bin-item-more')).toHaveCount(0);
    await row('Elsewhere').getByRole('button', { name: /to the end/ }).click();
    await expect(page.getByTestId('edit-clip')).toHaveCount(2);
    await saved(page);
    const doc = (await api(page, 'GET', `/api/edits/${editId}`)).body!.edit!.doc as unknown as { sources?: Array<{ id: string }> };
    const elsewhere = (await recordingsOf(page, otherId))[0];
    expect(doc.sources?.map((s) => s.id)).toContain(elsewhere.id);
    await page.screenshot({ path: test.info().outputPath('bin-other-show.png') });
    // A file of another show is never removed through this show's bin.
    const refused = await api(page, 'DELETE', `/api/edits/${editId}/bin/items/${elsewhere.id}`);
    expect(refused.status).toBe(404);
  } finally {
    for (const id of edits) await api(page, 'DELETE', `/api/edits/${id}`);
    fs.rmSync(WORK, { recursive: true, force: true });
    expect((await api(page, 'DELETE', `/api/projects/${showId}`)).status).toBe(200);
    expect((await api(page, 'DELETE', `/api/projects/${otherId}`)).status).toBe(200);
  }
});
